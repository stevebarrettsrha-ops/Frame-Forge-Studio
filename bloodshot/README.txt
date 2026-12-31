3D studio

The 3D scenes are rendered by Bloodshot (MIT license), https://github.com/anomalyco/bloodshot, version 0.1.0, commit 55e6798.
engine/ffstudio is one film written for FrameForge and built with it. Its source is engine/source/ffstudio.blood.

engine/core      The complete FFmpeg 8.1 libraries (GPL build by BtbN, https://github.com/BtbN/FFmpeg-Builds, version n8.1.4-54-gc9f829d653)
engine/bin       ffmpeg and ffprobe from the same build. Source: https://github.com/FFmpeg/FFmpeg, commit c9f829d653
engine/extra     Common Linux libraries from Ubuntu 24.04, used only when a computer lacks them. See LICENSES-libraries.txt
engine/libc      GNU C library from Ubuntu 24.04, LGPL 2.1 or later. Source: https://packages.ubuntu.com/source/noble/glibc
engine/vulkan    SwiftShader (Apache 2.0) and the Vulkan loader (Apache 2.0), from the Electron 38.1.0 release
engine/fonts     Poppins, SIL Open Font License 1.1
glyphs           Letter outlines made from the fonts in web/fonts, under the same licenses as those fonts
clips            Rendered for FrameForge. Free to use in your videos
bloodshot-full   The complete Bloodshot source. To write your own films, follow bloodshot-full/docs/setup.md

engine/core/libavcodec.so.62 is over the 100 MB that GitHub accepts, so the GitHub copy holds it as libavcodec.so.62.gz. FrameForge unpacks it the first time 3D is used.
