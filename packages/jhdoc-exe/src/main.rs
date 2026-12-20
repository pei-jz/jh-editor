//! jhdoc.exe: the JH Doc command line and MCP server.
//!
//! The engine (packages/jhdoc) and the MCP tools (packages/jhdoc-mcp) are the
//! same JS that runs on Node. Here it runs on QuickJS; `host.rs` gives it files
//! and processes, `browser.rs` talks to Chrome / Edge, and the modules in `js/`
//! put Node's names on top of those.
//!
//! One thread runs the JS. What comes from outside (a line on stdin, a message
//! from the browser) arrives through one channel, and timers are the channel's
//! timeout, so nothing else ever touches the JS state.
mod browser;
mod host;

use rquickjs::{CatchResultExt, CaughtError, Context, Ctx, Function, Module, Runtime};
use std::cell::{Cell, RefCell};
use std::rc::Rc;
use std::sync::mpsc::{channel, Receiver, RecvTimeoutError, Sender};
use std::time::{Duration, Instant};

/// What the JS is told about (`__jhdocEvent(kind, id, data)`).
pub enum Event {
    /// A line of stdin, or its end.
    Stdin(Option<String>),
    /// A message of the browser that `id` names, or its end.
    Browser(u32, Option<String>),
}

#[derive(Clone)]
pub struct Shared {
    pub events: Sender<Event>,
    /// Set by `exit(code)`: the loop ends.
    pub exit: Rc<Cell<Option<i32>>>,
    /// (when, id)
    pub timers: Rc<RefCell<Vec<(Instant, u32)>>>,
    pub browsers: Rc<RefCell<browser::Browsers>>,
}

/// The engine recurses over the document tree, and a QuickJS frame is large.
/// 16 MB is the most rquickjs takes as a limit (above that it stops checking);
/// the thread has twice that, for Rust's and C's own frames.
const JS_STACK: usize = 16 * 1024 * 1024;
/// With no timer set there is only the channel to wait for.
const FOREVER: Duration = Duration::from_secs(u32::MAX as u64);

fn main() {
    let thread = std::thread::Builder::new().stack_size(JS_STACK * 2).spawn(run).expect("thread");
    std::process::exit(thread.join().unwrap_or(2));
}

fn describe(e: CaughtError) -> String {
    match e {
        CaughtError::Exception(x) => {
            format!("{}\n{}", x.message().unwrap_or_default(), x.stack().unwrap_or_default())
        }
        other => other.to_string(),
    }
}

/// Calls the JS side's handler, then every promise job that follows from it.
fn deliver(ctx: &Context, kind: &str, id: u32, data: Option<String>) -> Result<(), String> {
    ctx.with(|ctx| -> Result<(), String> {
        let f: Function = ctx.globals().get("__jhdocEvent").map_err(|e| e.to_string())?;
        f.call::<_, ()>((kind, id, data)).catch(&ctx).map_err(describe)?;
        ctx.drain_jobs().map_err(|e| format!("a promise job failed: {e:?}"))?;
        Ok(())
    })
}

fn run() -> i32 {
    browser::keep_stdio_to_ourselves();
    let (tx, rx) = channel();
    let shared = Shared {
        events: tx,
        exit: Rc::new(Cell::new(None)),
        timers: Rc::new(RefCell::new(Vec::new())),
        browsers: Rc::new(RefCell::new(browser::Browsers::default())),
    };
    let result = start(&shared).and_then(|(rt, ctx)| {
        let code = pump(&ctx, &shared, &rx);
        // The process is about to end; taking the JS heap apart first is wasted time.
        std::mem::forget(ctx);
        std::mem::forget(rt);
        code
    });
    shared.browsers.borrow_mut().close_all();
    result.unwrap_or_else(|e| {
        eprintln!("{e}");
        2
    })
}

fn start(shared: &Shared) -> Result<(Runtime, Context), String> {
    let rt = Runtime::new().map_err(|e| e.to_string())?;
    rt.set_max_stack_size(JS_STACK);
    // The default threshold (256 KB) collects over and over while the bundle loads.
    rt.set_gc_threshold(64 * 1024 * 1024);
    let ctx = Context::full(&rt).map_err(|e| e.to_string())?;
    ctx.with(|ctx: Ctx| -> Result<(), String> {
        host::install(&ctx, shared).map_err(|e| e.to_string())?;
        let main = host::embedded("main.js").ok_or("main.js is not in this exe")?;
        Module::evaluate(ctx.clone(), "jhdoc.js", main).catch(&ctx).map_err(describe)?;
        ctx.drain_jobs().map_err(|e| format!("a promise job failed: {e:?}"))?;
        Ok(())
    })?;
    Ok((rt, ctx))
}

fn pump(ctx: &Context, shared: &Shared, rx: &Receiver<Event>) -> Result<i32, String> {
    loop {
        if let Some(code) = shared.exit.get() {
            return Ok(code);
        }
        let next = shared.timers.borrow().iter().copied().min();
        let wait = next.map_or(FOREVER, |(at, _)| at.saturating_duration_since(Instant::now()));
        match (rx.recv_timeout(wait), next) {
            (Ok(Event::Stdin(line)), _) => deliver(ctx, "stdin", 0, line)?,
            (Ok(Event::Browser(id, message)), _) => deliver(ctx, "browser", id, message)?,
            (Err(RecvTimeoutError::Timeout), Some((_, id))) => {
                shared.timers.borrow_mut().retain(|t| t.1 != id);
                deliver(ctx, "timer", id, None)?;
            }
            (Err(_), _) => {}
        }
    }
}
