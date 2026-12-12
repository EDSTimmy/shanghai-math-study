#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

#[cfg(target_os = "linux")]
fn configure_linux_gpu_acceleration() {
    use std::env;
    use std::path::Path;

    if env::var("MATHSTUDY_SOFTWARE_RENDER").ok().as_deref() == Some("1")
        || env::var("WEBKIT_DISABLE_DMABUF_RENDERER").ok().as_deref() == Some("1")
    {
        return;
    }

    let has_nvidia = Path::new("/dev/nvidia0").exists();
    let has_dri = Path::new("/dev/dri/renderD128").exists();
    if !has_nvidia && !has_dri {
        return;
    }

    let set_default = |k: &str, v: &str| {
        if env::var_os(k).is_none() {
            env::set_var(k, v);
        }
    };

    // WebKitGTK 2.52 在 NVIDIA + Wayland 原生协议下会静默回退 CPU 渲染或触发 Error 71；
    // 自动切至 XWayland (GDK_BACKEND=x11) + DMA-BUF 渲染器 + 4 线程 Skia GPU 绘制。
    // NVIDIA 专有驱动的 GBM 无法分配 WebKit 所需的 DMA-BUF 缓冲（"Failed to create GBM
    // buffer: Invalid argument" → 整窗白屏），因此改用 SHM 传输合成结果：页面绘制与合成
    // 仍由 ThreadedCompositor + SkiaGPUWorker 跑在独显上，仅最终帧经共享内存交给 GTK。
    if has_nvidia {
        if env::var_os("WAYLAND_DISPLAY").is_some() && env::var_os("DISPLAY").is_some() {
            set_default("GDK_BACKEND", "x11");
        }
        set_default("WEBKIT_FORCE_DMABUF_RENDERER", "1");
        set_default("WEBKIT_DMABUF_RENDERER_FORCE_SHM", "1");
    }

    set_default("WEBKIT_FORCE_COMPOSITING_MODE", "1");
    set_default("WEBKIT_SKIA_ENABLE_CPU_RENDERING", "0");
    set_default("WEBKIT_SKIA_GPU_PAINTING_THREADS", "4");
    set_default("WEBKIT_SKIA_ENABLE_DYNAMIC_MSAA", "1");
}

fn main() {
    #[cfg(target_os = "linux")]
    configure_linux_gpu_acceleration();

    mathstudy_lib::run()
}
