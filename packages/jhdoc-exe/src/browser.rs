//! Chrome / Edge with DevTools over two pipes: no port is opened, so no other
//! program on the machine can reach the browser while a page is checked.
//!
//! On Windows the browser takes the pipes as handle values
//! (--remote-debugging-io-pipes). Messages are JSON that ends with a NUL.
use crate::{host, Event};
use std::collections::HashMap;
use std::fs::File;
use std::io::{BufRead, BufReader, Error, Result, Write};
use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
use std::os::windows::process::CommandExt;
use std::process::{Child, Command, Stdio};
use std::sync::mpsc::Sender;
use std::time::Duration;
use windows_sys::Win32::Foundation::{SetHandleInformation, HANDLE, HANDLE_FLAG_INHERIT};
use windows_sys::Win32::System::Console::{GetStdHandle, STD_ERROR_HANDLE, STD_INPUT_HANDLE, STD_OUTPUT_HANDLE};
use windows_sys::Win32::System::JobObjects::{
    AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation, SetInformationJobObject, TerminateJobObject,
    JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
};
use windows_sys::Win32::System::Pipes::CreatePipe;

pub fn no_window(cmd: &mut Command) {
    cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
}

/// The app that started us may have handed us inheritable pipes. A browser that
/// got copies of them would hold the app's end open after we are gone.
pub fn keep_stdio_to_ourselves() {
    for which in [STD_INPUT_HANDLE, STD_OUTPUT_HANDLE, STD_ERROR_HANDLE] {
        // SAFETY: plain calls; a missing or invalid handle only makes them fail.
        unsafe { SetHandleInformation(GetStdHandle(which), HANDLE_FLAG_INHERIT, 0) };
    }
}

/// An anonymous pipe (read end, write end) that child processes do not get.
fn pipe() -> Result<(OwnedHandle, OwnedHandle)> {
    let (mut read, mut write): (HANDLE, HANDLE) = (std::ptr::null_mut(), std::ptr::null_mut());
    // SAFETY: the out pointers are valid, and each handle gets exactly one owner.
    unsafe {
        if CreatePipe(&mut read, &mut write, std::ptr::null(), 0) == 0 {
            return Err(Error::last_os_error());
        }
        Ok((OwnedHandle::from_raw_handle(read), OwnedHandle::from_raw_handle(write)))
    }
}

/// Lets child processes have the handle, and gives its value.
fn shared_value(handle: &OwnedHandle) -> Result<usize> {
    let raw = handle.as_raw_handle();
    // SAFETY: the handle is open for as long as it is borrowed.
    match unsafe { SetHandleInformation(raw as HANDLE, HANDLE_FLAG_INHERIT, HANDLE_FLAG_INHERIT) } {
        0 => Err(Error::last_os_error()),
        _ => Ok(raw as usize),
    }
}

/// A job that ends every process in it when its last handle closes, so also when
/// this process is killed: the browser's own children go with it.
fn job_for(child: &Child) -> Result<OwnedHandle> {
    // SAFETY: the structure is plain data that outlives the call, and the new
    // handle gets exactly one owner.
    unsafe {
        let raw = CreateJobObjectW(std::ptr::null(), std::ptr::null());
        if raw.is_null() {
            return Err(Error::last_os_error());
        }
        let job = OwnedHandle::from_raw_handle(raw);
        let mut limits: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
        limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        let size = size_of_val(&limits) as u32;
        if SetInformationJobObject(raw, JobObjectExtendedLimitInformation, (&raw const limits).cast(), size) == 0
            || AssignProcessToJobObject(raw, child.as_raw_handle()) == 0
        {
            return Err(Error::last_os_error());
        }
        Ok(job)
    }
}

struct Running {
    child: Child,
    /// None when the system refused one; then only the browser itself is ended.
    job: Option<OwnedHandle>,
    input: File,
    profile: String,
}

#[derive(Default)]
pub struct Browsers {
    last: u32,
    running: HashMap<u32, Running>,
}

impl Browsers {
    pub fn start(&mut self, exe: &str, args: &[String], events: Sender<Event>) -> Result<u32> {
        let profile = host::make_temp_dir(&std::env::temp_dir().join("jhdoc-browser-").to_string_lossy())?;
        let (child, input, output) = spawn(exe, args, &profile).inspect_err(|_| {
            let _ = std::fs::remove_dir_all(&profile);
        })?;
        self.last += 1;
        let id = self.last;
        std::thread::spawn(move || read_messages(id, output, &events));
        let job = job_for(&child).ok();
        self.running.insert(id, Running { child, job, input, profile });
        Ok(id)
    }

    pub fn send(&mut self, id: u32, message: &str) {
        if let Some(b) = self.running.get_mut(&id) {
            // A browser that is gone says so through the reading thread.
            let _ = b.input.write_all(message.as_bytes()).and_then(|()| b.input.write_all(&[0]));
        }
    }

    pub fn close(&mut self, id: u32) {
        let Some(mut b) = self.running.remove(&id) else { return };
        // Asked to close, it usually has; its files are free a little later.
        for _ in 0..20 {
            if matches!(b.child.try_wait(), Ok(Some(_))) {
                break;
            }
            std::thread::sleep(Duration::from_millis(50));
        }
        if let Some(job) = &b.job {
            // SAFETY: the handle is open.
            unsafe { TerminateJobObject(job.as_raw_handle(), 1) };
        }
        let _ = b.child.kill();
        let _ = b.child.wait();
        for _ in 0..50 {
            if std::fs::remove_dir_all(&b.profile).is_ok() {
                return;
            }
            std::thread::sleep(Duration::from_millis(100));
        }
    }

    pub fn close_all(&mut self) {
        for id in self.running.keys().copied().collect::<Vec<_>>() {
            self.close(id);
        }
    }
}

/// The child's ends of the pipes close here on return, so the browser's own are
/// the only ones left and its exit ends the reading thread.
fn spawn(exe: &str, args: &[String], profile: &str) -> Result<(Child, File, File)> {
    let (their_input, our_input) = pipe()?;
    let (our_output, their_output) = pipe()?;
    let pipes = format!("{},{}", shared_value(&their_input)?, shared_value(&their_output)?);
    let child = Command::new(exe)
        .arg("--remote-debugging-pipe")
        .arg(format!("--remote-debugging-io-pipes={pipes}"))
        .arg(format!("--user-data-dir={profile}"))
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()?;
    Ok((child, File::from(our_input), File::from(our_output)))
}

fn read_messages(id: u32, output: File, events: &Sender<Event>) {
    let mut output = BufReader::new(output);
    loop {
        let mut message = Vec::new();
        let whole = output.read_until(0, &mut message).is_ok() && message.pop() == Some(0);
        let text = whole.then(|| String::from_utf8_lossy(&message).into_owned());
        if events.send(Event::Browser(id, text)).is_err() || !whole {
            return;
        }
    }
}
