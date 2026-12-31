# FrameForge Studio

A video editor that runs on your own computer. Videos can be up to 12 hours long.

## Start it

**Windows:** unzip the folder somewhere permanent, such as Documents, and double-click `start_windows.bat`. The first start downloads Python and FFmpeg into the `runtime` folder. After that, use the **FrameForge Studio** icon it puts on your desktop and in the Start menu.

**Linux:** open a terminal in the folder and run `bash start_mac_linux.sh --app`. The first start does the same downloads and adds an icon to your applications menu and desktop.

**Mac:** double-click `FrameForge Studio.command`.

Use an up-to-date Edge or Chrome, with graphics acceleration on. Finished videos go to the `exports` folder.

## Coming from an older version

Copy the `data` folder (your projects and media) and the `runtime` folder (saves the download) from the old FrameForge folder into this one, replacing what is there. Old projects open as they are. Keep the old folder until you have checked them.

## 3D studio

The **3D studio** page makes real 3D scenes with Bloodshot, a free film engine: titles, a record player with your picture on the label, framed pictures, a phone, your own `.glb` or `.obj` models, and moving backgrounds.

- **Linux (64-bit):** works straight away.
- **Windows:** needs Windows' own Linux feature once. Open PowerShell as administrator, run `wsl --install`, restart, let Ubuntu finish, then press **Check again** on the page.
- **Mac:** use the ready-made clips.
- The ready-made clips work on every computer.
- Each frame of light is calculated, so a few seconds can take many minutes. The page shows an estimate. You can keep editing meanwhile. Start with **Small** and **Quick and grainy** to check a scene.

The `bloodshot` folder also holds the complete Bloodshot source and FFmpeg libraries.

## Good to know

- **Leave the FrameForge window open while it exports.** If it closes or the computer restarts, open **Export** again and press **Resume**. Finished parts are kept.
- Repeating parts, such as loops, photos and spinning records, are rendered once and reused, so long videos export quickly. Sound waves and spectrum bars follow the music, so every second of those has to be rendered.
- If playback stutters, set the preview to **Half** or **Quarter** under the canvas. Exports always use full quality.
- Things marked "on export" (voice effects, noise reduction, stabilizing, smooth slow motion) are heard or seen in the finished video, not in the preview.
- **Captions from speech** downloads a speech reader the first time, then works offline.
- Drop a font (`.ttf`), a color preset (`.cube`) or subtitles (`.srt`) onto the window to add them.

## Where things are

| Place | What is there |
|---|---|
| Left side | Media, templates, text, elements, effects, transitions, filters, audio, captions, makers, projects |
| Right side | Settings for what you selected. The diamond beside a setting adds a keyframe |
| Top | Shorts, Music video and 3D studio pages, canvas size, light or dark, export |
| Right-click a clip | Split, copy style, group, replace, freeze, reverse, separate sound, loop, lock |

Press `?` in the editor for all keyboard shortcuts.

If something breaks, delete the `runtime` folder and start again. It will be downloaded fresh.
