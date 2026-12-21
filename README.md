# SunoDL

A small Windows app. Paste a Suno or Insmelo link, and it saves the song as an MP3 on your computer, with the cover art inside the file.

No account and no login are needed.

## Use it

1. Copy `SunoDL.exe` anywhere you like — a folder, a USB stick, the desktop.
2. Double-click it. A small window with the icon and "Loading..." shows while the file unpacks itself to a temp folder — on a slow disk this can take half a minute. Then the app window opens.
3. Paste a link. These forms work:
   - `https://suno.com/song/<id>`
   - `https://suno.com/s/<code>` (the Share button link)
   - a bare Suno song ID
   - `https://insmelo.com/explore/song/<code>` (any language prefix, such as `/pt/explore/song/...`, also works)
4. Press **Paste** to put a copied link into the field, or paste it with Ctrl+V.
5. Press **Download**. Wait for the bar.

Tick **Also save an MP4 video for Facebook** before you press **Download** to get a video copy too.

Press **Choose cover image** before **Download** to use your own picture instead of the song cover. The app makes a 720×720 cover from the picture. Tick **Add the song title to the cover** to put the song title on it at the bottom; untick it to use the picture as it is. This cover goes into the MP3 and into the MP4 video. Press **Clear** to use the song cover again.

The file is one 120 MB `.exe`. It needs no install. It adds no registry entries. When you close it, it removes the temp folder it made.

Files go to `Music\SunoDL` by default. Use **Settings** in the app to pick another folder.

- `<Title>.mp3` — the audio, 192 kbps, with the cover art inside
- `<Title>.mp4` — only with the Facebook box ticked: the cover art on a still video, 720×720, with the song as AAC audio

If the MP4 step fails, the MP3 stays and the app says why. If the MP3 is already saved and you tick the box, the app makes only the missing MP4.

The M4A, JPG and TXT files are working files. They are deleted once the MP3 is ready.

If a song with the same name is already in the folder, the app asks: **Overwrite**, **Save with new name**, or **Cancel**. With a new name, the app adds ` (2)`, ` (3)` and so on. With **Overwrite**, the old MP3 is replaced. With **Cancel**, nothing is saved.

## Settings

The **Settings** section has one choice: the download folder. The default is `Music\SunoDL`.

- **Change folder** opens a folder picker. The app saves the choice in `settings.json` in the app data folder (`%APPDATA%\SunoDL`), so it stays after a restart.
- **Use Music folder** goes back to the default.
- The **Saved** list always shows the songs in the current folder.

## Format

Every song is saved as **MP3, 192 kbps**, made by the ffmpeg copy inside the app. The cover art sits inside the file, so players show it. Title and artist are set too.

The app saves the M4A from Suno first, then converts it. When the conversion works, the M4A, the JPG and the TXT are deleted, because the cover art is now inside the MP3. **If the conversion fails, the M4A stays** and the app says why.

### MP4 video for Facebook

Tick the checkbox **Also save an MP4 video for Facebook** before **Download**. The app then also saves `<Title>.mp4` next to the MP3.

The video is 720×720, H.264 with AAC audio at 192 kbps, and starts fast on the web (`faststart`). It shows the cover art as a still picture while the song plays. If the song has no cover art, the app uses a plain dark picture instead.

### Insmelo links

Insmelo pages hold the song data for their own player, and the audio is a plain MP3, so the app reads the title, the singer, the cover and the audio from the page and saves the MP3 as it comes. No re-encode, so the bitrate is the one Insmelo gives. The Facebook MP4 box works for Insmelo songs too. Lyrics are not saved for Insmelo songs. With a chosen cover image, the app adds the cover to the Insmelo MP3 without encoding the audio again.

### Cover image

**Choose cover image** opens a file picker for JPG, PNG, WebP or BMP files. The picture is cropped to a square and scaled to 720×720. Tick **Add the song title to the cover** (the default) to draw the song title on the picture as an overlay in warm cream. Every line of a long title is centred on the cover. Untick it to use the picture with no text. The app uses this cover in the MP3 tags and as the still picture in the MP4 video. The choice is not saved; press **Clear** or restart the app to use the song cover again.

The title font is **Rye**, a vintage blues and western poster style. It travels inside the app (`assets/fonts/Rye-Regular.ttf`, with its SIL Open Font License in `OFL.txt`). If the font file is missing, the app falls back to Segoe UI Bold.

## Notes

- One song at a time. Playlists are not supported.
- Public and unlisted songs work. Nothing needs your password or token.
- Suno can change how it serves files. If it does, the app shows Suno's error.

## Build the single .exe

The app in `src/` is packed into one portable file:

```sh
bun install
bun run build:portable
```

The result is `dist\SunoDL.exe`. It carries Electron 45.7.0 and the ffmpeg from `bin/`. `bin/` goes in through `extraResources` in `package.json`.

The script `tools/build-portable.sh` does three steps:

1. `electron-builder --win --dir` makes `dist\win-unpacked`.
2. `tools/rcedit-x64.exe` puts the app icon and the name SunoDL into `dist\win-unpacked\SunoDL.exe`.
3. `electron-builder --win portable --prepackaged dist\win-unpacked` wraps that folder into the one file.

Signing and exe metadata editing stay off (`"signAndEditExecutable": false`). Without that setting, electron-builder fails on this computer, because it must create symbolic links and that needs admin rights. rcedit does the icon and name work instead.

## Start splash

`assets/splash.bmp` is shown by the portable launcher while it unpacks. It is a plain 24-bit BMP, because the NSIS background plugin only accepts that. `tools/check-splash.ps1` reports when the splash window and the app window appear.

## App icon

- `assets/icon.png` — 512 px, used for the window and taskbar icon.
- `assets/icon.ico` — 16, 24, 32, 48, 64, 128 and 256 px, used for the exe file icon.
- `assets/icon-source.jpg` — the artwork.

To make a new set from new artwork, replace `assets/icon-source.jpg` and run:

```sh
./tools/make-icon.sh
```

It cuts the white corners to transparent, scales the sizes with ffmpeg, and writes the `.ico` with `tools/ico.js`.

`tools/verify-icons.ps1` reads the icon back out of a built exe, so you can look at what Windows will show.

## The bundled ffmpeg

`bin/ffmpeg.exe` is the ffmpeg-static 5.3.0 build (ffmpeg 6.1.1, GPL). It is bundled so MP3 works without any install. Its licence is in `bin/FFMPEG-LICENSE.txt`.

To update it:

```sh
bun add -d ffmpeg-static
cp node_modules/ffmpeg-static/ffmpeg.exe bin/ffmpeg.exe
```

## Build the plain folder version

`./build.sh` makes an unpacked folder instead: `SunoDL\SunoDL.exe`. Same app, faster start, but it is a folder, not one file. Useful while changing the code.

## Check without a window

```sh
dist\SunoDL.exe --selftest "https://suno.com/s/XXXX"
```

It prints the result and writes the same text to `%TEMP%\sunodl-selftest.log`.

More options use environment variables. `SUNODL_COVER=<image path>` uses your own cover image. `SUNODL_COVER_TEXT=0` keeps the title text off that cover. `SUNODL_ON_EXISTS=overwrite|rename|cancel` answers the "file exists" question without a dialog; the default is `cancel`. For example, in PowerShell:

```powershell
$env:SUNODL_ON_EXISTS = "rename"
.\SunoDL.exe --selftest "https://insmelo.com/explore/song/XXXX"
```

## Files

- `src/main.js` — window and download logic (link to song ID, song details, key, decrypt, save, convert).
- `src/preload.js` — the safe bridge between the page and the download code.
- `src/ui.html` — the window contents and the format choice.
- `bin/ffmpeg.exe` — the bundled MP3 encoder.
- `assets/fonts/` — the Rye title font and its licence.
- `package.json` — the single-file build.
- `build.sh` — the plain folder build.

Use this for songs you own or may keep.
