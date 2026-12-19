fn main() {
    // Tauri does not notice a new icon by itself.
    println!("cargo:rerun-if-changed=icons");
    // The version comes from there, and is also written into the program file.
    println!("cargo:rerun-if-changed=../package.json");
    tauri_build::build()
}
