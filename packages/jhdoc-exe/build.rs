//! Puts the files that scripts/build-jhdoc-mcp.mjs prepared (the bundled JS and
//! the engine's catalog, themes and so on) into the exe.
//!
//! JHDOC_EXE_FILES names the folder; without it, target/jhdoc-exe/files of this
//! repository. `main.js` in it is the program, the rest is read as `jhdoc:\...`.
use std::fmt::Write;
use std::path::{Path, PathBuf};

fn walk(dir: &Path, rel: &str, out: &mut Vec<(String, PathBuf)>) {
    let entries = std::fs::read_dir(dir).unwrap_or_else(|e| panic!("{}: {e}. Run: npm run build:mcp", dir.display()));
    for p in entries.map(|e| e.unwrap().path()) {
        let name = p.file_name().unwrap().to_str().unwrap();
        let rel = if rel.is_empty() { name.to_string() } else { format!("{rel}/{name}") };
        if p.is_dir() {
            walk(&p, &rel, out);
        } else {
            out.push((rel, p));
        }
    }
}

fn main() {
    println!("cargo:rerun-if-env-changed=JHDOC_EXE_FILES");
    let dir = std::env::var_os("JHDOC_EXE_FILES").map(PathBuf::from).unwrap_or_else(|| {
        Path::new(&std::env::var_os("CARGO_MANIFEST_DIR").unwrap()).join("../../target/jhdoc-exe/files")
    });
    println!("cargo:rerun-if-changed={}", dir.display());
    let mut files = Vec::new();
    walk(&dir, "", &mut files);
    // host.rs looks names up with a binary search.
    files.sort();
    let mut code = String::from("pub static FILES: &[(&str, &[u8])] = &[\n");
    for (rel, path) in &files {
        writeln!(code, "    ({rel:?}, include_bytes!({:?})),", path.to_str().unwrap()).unwrap();
    }
    code.push_str("];\n");
    let out = Path::new(&std::env::var_os("OUT_DIR").unwrap()).join("files.rs");
    std::fs::write(out, code).unwrap();
}
