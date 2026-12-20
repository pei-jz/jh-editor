//! What the JS can ask for (`__jhdocHost`): files, the environment, output,
//! git, timers and the browser. Paths that start with `jhdoc:\` are the files
//! inside the exe.
use crate::{browser, Event, Shared};
use base64::{engine::general_purpose::STANDARD, Engine};
use rquickjs::{Ctx, Exception, Function, Object, Result, TypedArray, Value};
use std::io::{BufRead, Read, Write};
use std::path::Path;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

include!(concat!(env!("OUT_DIR"), "/files.rs"));

pub fn embedded(name: &str) -> Option<&'static [u8]> {
    FILES.binary_search_by(|(n, _)| (*n).cmp(name)).ok().map(|i| FILES[i].1)
}

/// `jhdoc:\catalog\catalog.json` -> `catalog/catalog.json`
fn inside(path: &str) -> Option<String> {
    let rest = path.strip_prefix("jhdoc:")?;
    Some(rest.replace('\\', "/").trim_matches('/').to_string())
}

/// Names directly under an embedded folder, or None when there is no such folder.
fn embedded_dir(dir: &str) -> Option<Vec<String>> {
    let head = format!("{dir}/");
    let mut names: Vec<String> = FILES
        .iter()
        .filter_map(|(n, _)| n.strip_prefix(&head))
        .map(|n| n.split('/').next().unwrap_or(n).to_string())
        .collect();
    names.dedup();
    (!names.is_empty()).then_some(names)
}

fn throw(ctx: &Ctx, what: &str, path: &str, e: impl std::fmt::Display) -> rquickjs::Error {
    Exception::throw_message(ctx, &format!("{what}: {path} ({e})"))
}

/// "file" / "dir" / None
fn kind(path: String) -> Option<&'static str> {
    if let Some(name) = inside(&path) {
        return if embedded(&name).is_some() { Some("file") } else { embedded_dir(&name).map(|_| "dir") };
    }
    let m = std::fs::metadata(path).ok()?;
    Some(if m.is_dir() { "dir" } else { "file" })
}

fn read(ctx: &Ctx, path: &str) -> Result<Vec<u8>> {
    if let Some(name) = inside(path) {
        return embedded(&name).map(<[u8]>::to_vec).ok_or_else(|| throw(ctx, "cannot read", path, "not in this exe"));
    }
    std::fs::read(path).map_err(|e| throw(ctx, "cannot read", path, e))
}

fn list(ctx: Ctx, path: String) -> Result<Vec<String>> {
    if let Some(name) = inside(&path) {
        return embedded_dir(&name).ok_or_else(|| throw(&ctx, "cannot read", &path, "not in this exe"));
    }
    let entries = std::fs::read_dir(&path).map_err(|e| throw(&ctx, "cannot read", &path, e))?;
    Ok(entries.flatten().map(|e| e.file_name().to_string_lossy().into_owned()).collect())
}

/// Text or a Uint8Array
fn bytes_of(v: &Value) -> Option<Vec<u8>> {
    if let Some(s) = v.as_string() {
        return s.to_string().ok().map(String::into_bytes);
    }
    let a = TypedArray::<u8>::from_value(v.clone()).ok()?;
    // SAFETY: copied before any JS can run again.
    unsafe { a.as_bytes() }.map(<[u8]>::to_vec)
}

fn write(ctx: Ctx, path: String, data: Value) -> Result<()> {
    let bytes = bytes_of(&data).ok_or_else(|| throw(&ctx, "cannot write", &path, "not text or bytes"))?;
    std::fs::write(&path, bytes).map_err(|e| throw(&ctx, "cannot write", &path, e))
}

fn remove(ctx: Ctx, path: String) -> Result<()> {
    let p = Path::new(&path);
    let done = if p.is_dir() { std::fs::remove_dir_all(p) } else { std::fs::remove_file(p) };
    match done {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(throw(&ctx, "cannot remove", &path, e)),
        _ => Ok(()),
    }
}

fn text(bytes: Vec<u8>) -> String {
    String::from_utf8(bytes).unwrap_or_else(|e| String::from_utf8_lossy(e.as_bytes()).into_owned())
}

/// A new folder `<prefix>xxxxxx`, as Node's mkdtemp makes it.
pub fn make_temp_dir(prefix: &str) -> std::io::Result<String> {
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_nanos() as u64);
    let mut seed = now ^ (u64::from(std::process::id()) << 32);
    for _ in 0..100 {
        let mut name = String::from(prefix);
        for _ in 0..6 {
            seed = seed.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
            name.push(b"abcdefghijklmnopqrstuvwxyz0123456789"[(seed >> 33) as usize % 36] as char);
        }
        match std::fs::create_dir(&name) {
            Ok(()) => return Ok(name),
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {}
            Err(e) => return Err(e),
        }
    }
    Err(std::io::ErrorKind::AlreadyExists.into())
}

/// Runs a program to its end: (exit code or -1, stdout, stderr)
fn exec(ctx: Ctx, program: String, args: Vec<String>, cwd: String) -> Result<Vec<String>> {
    let mut cmd = Command::new(&program);
    cmd.args(args).current_dir(cwd).stdin(Stdio::null());
    browser::no_window(&mut cmd);
    let out = cmd.output().map_err(|e| throw(&ctx, "cannot run", &program, e))?;
    Ok(vec![out.status.code().unwrap_or(-1).to_string(), text(out.stdout), text(out.stderr)])
}

fn read_lines(shared: &Shared) {
    let tx = shared.events.clone();
    std::thread::spawn(move || {
        let mut stdin = std::io::stdin().lock();
        loop {
            let mut line = Vec::new();
            let more = matches!(stdin.read_until(b'\n', &mut line), Ok(n) if n > 0);
            if tx.send(Event::Stdin(more.then(|| text(line)))).is_err() || !more {
                return;
            }
        }
    });
}

pub fn install(ctx: &Ctx, shared: &Shared) -> Result<()> {
    let host = Object::new(ctx.clone())?;
    macro_rules! def {
        ($name:literal, $f:expr) => {
            host.set($name, Function::new(ctx.clone(), $f)?)?
        };
    }

    // files
    def!("kind", kind);
    def!("readText", |ctx: Ctx, p: String| read(&ctx, &p).map(text));
    def!("readBase64", |ctx: Ctx, p: String| read(&ctx, &p).map(|b| STANDARD.encode(b)));
    def!("write", write);
    def!("list", list);
    def!("makeDir", |ctx: Ctx, p: String| std::fs::create_dir_all(&p).map_err(|e| throw(&ctx, "cannot create", &p, e)));
    def!("makeTempDir", |ctx: Ctx, p: String| make_temp_dir(&p).map_err(|e| throw(&ctx, "cannot create", &p, e)));
    def!("remove", remove);

    // the process
    def!("args", || std::env::args_os().skip(1).map(|a| a.to_string_lossy().into_owned()).collect::<Vec<_>>());
    def!("cwd", || std::env::current_dir().map(|d| d.to_string_lossy().into_owned()).unwrap_or_default());
    def!("env", |name: String| std::env::var_os(name).map(|v| v.to_string_lossy().into_owned()));
    def!("tempDir", || std::env::temp_dir().to_string_lossy().into_owned());
    // A reader that went away is not worth a message: there is nobody to read it.
    def!("stdout", |s: String| {
        let mut out = std::io::stdout().lock();
        let _ = out.write_all(s.as_bytes()).and_then(|()| out.flush());
    });
    def!("stderr", |s: String| {
        let _ = std::io::stderr().write_all(s.as_bytes());
    });
    def!("readStdin", || {
        let mut all = Vec::new();
        let _ = std::io::stdin().read_to_end(&mut all);
        text(all)
    });
    def!("exec", exec);
    let s = shared.clone();
    def!("readLines", move || read_lines(&s));
    let exit = shared.exit.clone();
    def!("exit", move |code: i32| exit.set(Some(code)));
    let timers = shared.timers.clone();
    def!("setTimer", move |id: u32, ms: f64| {
        let wait = Duration::from_millis(ms.clamp(0.0, 86_400_000.0) as u64);
        timers.borrow_mut().push((Instant::now() + wait, id));
    });
    let timers = shared.timers.clone();
    def!("clearTimer", move |id: u32| timers.borrow_mut().retain(|t| t.1 != id));

    // bytes
    def!("encodeBase64", |ctx: Ctx, data: Value| -> Result<String> {
        bytes_of(&data).map(|b| STANDARD.encode(b)).ok_or_else(|| Exception::throw_type(&ctx, "not bytes"))
    });
    def!("decodeBase64", decode_base64);
    def!("byteLength", |s: String| s.len());

    // the browser
    let s = shared.clone();
    def!("browserStart", move |ctx: Ctx, exe: String, args: Vec<String>| -> Result<u32> {
        s.browsers.borrow_mut().start(&exe, &args, s.events.clone()).map_err(|e| throw(&ctx, "cannot start", &exe, e))
    });
    let b = shared.browsers.clone();
    def!("browserSend", move |id: u32, message: String| b.borrow_mut().send(id, &message));
    let b = shared.browsers.clone();
    def!("browserClose", move |id: u32| b.borrow_mut().close(id));

    ctx.globals().set("__jhdocHost", host)
}

fn decode_base64<'js>(ctx: Ctx<'js>, s: String) -> Result<TypedArray<'js, u8>> {
    let bytes = STANDARD.decode(s).map_err(|e| Exception::throw_message(&ctx, &e.to_string()))?;
    TypedArray::new(ctx, bytes)
}
