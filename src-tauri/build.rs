fn main() {
    // Tauri does not notice a new icon by itself.
    println!("cargo:rerun-if-changed=icons");
    tauri_build::build()
}
