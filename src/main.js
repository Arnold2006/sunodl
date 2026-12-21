'use strict';

const { app, BrowserWindow, ipcMain, shell, dialog, clipboard } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const fsp = fs.promises;
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');

const API = 'https://studio-api.prod.suno.com/api';
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const FOLDER = 'SunoDL';
const MP3_BITRATE = '192k';

// The download folder is kept in settings.json in the app data folder.
// With no choice saved, songs go to Music\SunoDL.
let settings = { folder: '' };

function defaultDir() {
  return path.join(app.getPath('music'), FOLDER);
}

function settingsFile() {
  return path.join(app.getPath('userData'), 'settings.json');
}

function loadSettings() {
  try {
    const data = JSON.parse(fs.readFileSync(settingsFile(), 'utf8'));
    if (data && typeof data.folder === 'string' && data.folder.trim()) {
      settings.folder = data.folder.trim();
    }
  } catch {}
}

function saveSettings() {
  try {
    fs.mkdirSync(path.dirname(settingsFile()), { recursive: true });
    fs.writeFileSync(settingsFile(), JSON.stringify(settings, null, 2));
  } catch {}
}

function outDir() {
  return settings.folder || defaultDir();
}

function settingsInfo() {
  return { folder: outDir(), defaultFolder: defaultDir(), isDefault: !settings.folder };
}

function sanitize(name) {
  const clean = String(name || '')
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\.+$/, '');
  return clean.slice(0, 110) || 'untitled';
}

// Ask what to do when a song with the same name is already in the folder.
// In check mode, options.onExists gives the answer without a dialog.
async function askExists(title, fileName, onExists) {
  if (typeof onExists === 'function') {
    const answer = await onExists({ title, file: fileName });
    return answer === 'overwrite' || answer === 'rename' ? answer : 'cancel';
  }
  const opts = {
    type: 'question',
    buttons: ['Overwrite', 'Save with new name', 'Cancel'],
    defaultId: 1,
    cancelId: 2,
    noLink: true,
    title: 'SunoDL',
    message: `"${fileName}" is already in the download folder.`,
    detail: 'Do you want to overwrite the file, or save the song with a new name?',
  };
  const win = BrowserWindow.getFocusedWindow();
  const res = win ? await dialog.showMessageBox(win, opts) : await dialog.showMessageBox(opts);
  return ['overwrite', 'rename', 'cancel'][res.response] || 'cancel';
}

// Find a free name: Title (2), Title (3), and so on.
function uniqueBase(dir, base) {
  for (let n = 2; ; n++) {
    const name = `${base} (${n})`;
    const taken = ['.mp3', '.mp4', '.m4a'].some((ext) => fs.existsSync(path.join(dir, name + ext)));
    if (!taken) return name;
  }
}

// ffmpeg travels with the app. Look next to the exe first, then in the repo.
function ffmpegPath() {
  const roots = [];
  if (process.resourcesPath) roots.push(path.join(process.resourcesPath, 'bin'));
  roots.push(path.join(__dirname, '..', 'bin'));
  roots.push(path.join(__dirname, '..', 'node_modules', 'ffmpeg-static'));
  for (const root of roots) {
    for (const name of ['ffmpeg.exe', 'ffmpeg']) {
      const candidate = path.join(root, name);
      if (fs.existsSync(candidate)) return candidate;
    }
  }
  return null;
}

function runProcess(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    let stderr = '';
    const child = spawn(command, args, { windowsHide: true, cwd: options.cwd });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
      if (stderr.length > 4000) stderr = stderr.slice(-4000);
    });
    child.on('error', (error) => reject(error));
    child.on('close', (code) => {
      if (code === 0) {
        resolve();
        return;
      }
      const lines = stderr.trim().split('\n').filter(Boolean);
      const tail = lines.length ? lines.slice(-2).join(' ') : `code ${code}`;
      reject(new Error(tail));
    });
  });
}

// The bundled Rye font gives the cover title a vintage blues poster look.
function fontFile() {
  const bundled = [];
  if (process.resourcesPath) {
    bundled.push(path.join(process.resourcesPath, 'fonts', 'Rye-Regular.ttf'));
  }
  bundled.push(path.join(__dirname, '..', 'assets', 'fonts', 'Rye-Regular.ttf'));
  for (const file of bundled) {
    if (fs.existsSync(file)) return file;
  }
  const winDir = process.env.WINDIR || process.env.SystemRoot || 'C:\\Windows';
  for (const name of ['segoeuib.ttf', 'arialbd.ttf', 'segoeui.ttf', 'arial.ttf']) {
    const candidate = path.join(winDir, 'Fonts', name);
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

// Break a long title into short lines so it fits on the cover.
function wrapTitle(title, maxChars = 22, maxLines = 3) {
  const words = String(title || '').trim().replace(/\s+/g, ' ').split(' ').filter(Boolean);
  const lines = [];
  let current = '';
  for (let word of words) {
    while (word.length > maxChars) {
      if (current) {
        lines.push(current);
        current = '';
      }
      lines.push(word.slice(0, maxChars));
      word = word.slice(maxChars);
    }
    if (!word) continue;
    if (!current) current = word;
    else if ((current + ' ' + word).length <= maxChars) current += ' ' + word;
    else {
      lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  if (!lines.length) return [];
  if (lines.length > maxLines) {
    const kept = lines.slice(0, maxLines);
    let last = kept[maxLines - 1];
    if (last.length > maxChars - 1) last = last.slice(0, maxChars - 1).trimEnd();
    kept[maxLines - 1] = last + '…';
    return kept;
  }
  return lines;
}

// Make a 720x720 cover from the chosen picture. The song title is drawn on
// it only when withTitle is true.
async function renderCover(inputPath, title, outPath, withTitle = true) {
  const ffmpeg = ffmpegPath();
  if (!ffmpeg) throw new Error('The bundled ffmpeg is missing.');

  const tempDir = app.getPath('temp');
  const textName = `sunodl-title-${crypto.randomUUID()}.txt`;
  const textFile = path.join(tempDir, textName);
  const lines = withTitle ? wrapTitle(title) : [];
  const filters = [
    'scale=720:720:force_original_aspect_ratio=increase',
    'crop=720:720',
  ];
  const font = fontFile();
  if (lines.length && font) {
    await fsp.writeFile(textFile, lines.join('\n'), 'utf8');
    const fontSize = lines.length === 1 ? 46 : lines.length === 2 ? 38 : 32;
    const fontEsc = font.replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "\\'");
    filters.push(
      `drawtext=textfile='${textName}':expansion=none:fontfile='${fontEsc}':fontcolor=0xF3D98B:fontsize=${fontSize}:line_spacing=10:borderw=3:bordercolor=black@0.75:box=1:boxcolor=black@0.55:boxborderw=22:text_align=center:x=(w-text_w)/2:y=h-text_h-36`
    );
  }
  const args = [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-i', inputPath,
    '-vf', filters.join(','),
    '-frames:v', '1', '-q:v', '2', '-f', 'image2', '-c:v', 'mjpeg', outPath,
  ];
  try {
    await runProcess(ffmpeg, args, { cwd: tempDir });
    const stat = await fsp.stat(outPath);
    if (!stat.size) throw new Error('ffmpeg wrote an empty cover.');
  } finally {
    await fsp.rm(textFile, { force: true }).catch(() => {});
  }
}

// Add a cover to an Insmelo MP3 without encoding the audio again.
async function addCoverToMp3(sourcePath, targetPath, coverPath, meta) {
  const ffmpeg = ffmpegPath();
  if (!ffmpeg) throw new Error('The bundled ffmpeg is missing.');

  const tempPath = `${targetPath}.part`;
  const args = [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-i', sourcePath,
    '-i', coverPath,
    '-map', '0:a:0',
    '-map', '1:v:0',
    '-c', 'copy',
    '-id3v2_version', '3',
    '-metadata:s:v', 'title=Album cover',
    '-metadata:s:v', 'comment=Cover (front)',
  ];
  if (meta.title) args.push('-metadata', `title=${meta.title}`);
  if (meta.artist) args.push('-metadata', `artist=${meta.artist}`);
  args.push('-f', 'mp3', tempPath);

  try {
    await runProcess(ffmpeg, args);
    const stat = await fsp.stat(tempPath);
    if (!stat.size) throw new Error('ffmpeg wrote an empty file.');
    await fsp.rm(targetPath, { force: true });
    await fsp.rename(tempPath, targetPath);
    return stat.size;
  } catch (error) {
    await fsp.rm(tempPath, { force: true }).catch(() => {});
    throw error;
  }
}

// Turn a pasted link (song page, short share link, or bare ID) into a song ID.
async function resolveSongId(input) {
  const text = String(input || '').trim();
  if (!text) throw new Error('Paste a Suno link first.');

  if (!/^https?:\/\//i.test(text)) {
    const bare = text.match(UUID_RE);
    if (bare) return bare[0].toLowerCase();
    throw new Error('That does not look like a Suno link.');
  }

  let url;
  try {
    url = new URL(text);
  } catch {
    throw new Error('That does not look like a Suno link.');
  }
  if (!/(^|\.)suno\.com$/i.test(url.hostname)) {
    throw new Error('Use a link from suno.com or insmelo.com.');
  }

  const direct = url.pathname.match(UUID_RE);
  if (direct) return direct[0].toLowerCase();

  // A short /s/... link only tells us its ID after the redirect is followed.
  const res = await fetch(url.toString(), {
    redirect: 'follow',
    headers: { 'user-agent': UA },
  });
  try {
    await res.body?.cancel();
  } catch {}
  const found = String(res.url || '').match(UUID_RE);
  if (found) return found[0].toLowerCase();
  throw new Error('I could not find a song ID in that link.');
}

async function getJson(url, init = {}) {
  const res = await fetch(url, {
    ...init,
    headers: {
      'user-agent': UA,
      accept: 'application/json',
      ...(init.headers || {}),
    },
  });
  const text = await res.text();
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {}

  if (!res.ok) {
    let detail = data && (data.detail || data.error);
    if (detail && typeof detail !== 'string') detail = JSON.stringify(detail);
    const tail = String(detail || text.slice(0, 200)).trim();
    throw new Error(`Suno answered ${res.status}${tail ? ': ' + tail : ''}`);
  }
  if (!data) throw new Error('Suno sent a reply I could not read.');
  return data;
}

// Suno sends the file encrypted. The key comes from the same route its own
// web player uses, and it works for a guest (no account, no token).
async function decryptAudio(id, mediaUrl, progress) {
  progress({ phase: 'Getting the key', percent: 10 });
  const rights = await getJson(`${API}/mango/rights`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: 'https://suno.com' },
    body: JSON.stringify({
      content_params: { content_id: id, content_type: 'clip' },
    }),
  });
  if (!rights.key || !rights.iv || !rights.glt) {
    throw new Error('Suno did not give a key for this song.');
  }

  const userKey = crypto.createHash('sha256').update(rights.glt).digest();
  const unwrap = (base64) => {
    const wrapped = Buffer.from(String(base64), 'base64');
    if (wrapped.length < 29) throw new Error('Suno sent a key I could not read.');
    const decipher = crypto.createDecipheriv(
      'aes-256-gcm',
      userKey,
      wrapped.subarray(0, 12)
    );
    decipher.setAAD(Buffer.from(id, 'utf8'));
    decipher.setAuthTag(wrapped.subarray(wrapped.length - 16));
    return Buffer.concat([
      decipher.update(wrapped.subarray(12, wrapped.length - 16)),
      decipher.final(),
    ]);
  };

  const key = unwrap(rights.key);
  const iv = unwrap(rights.iv);

  progress({ phase: 'Downloading audio', percent: 15 });
  const res = await fetch(mediaUrl, { headers: { 'user-agent': UA } });
  if (!res.ok) throw new Error(`The audio file did not load (${res.status}).`);

  const total = Number(res.headers.get('content-length')) || 0;
  const chunks = [];
  let got = 0;
  for await (const chunk of res.body) {
    const buf = Buffer.from(chunk);
    chunks.push(buf);
    got += buf.length;
    if (total) {
      progress({
        phase: 'Downloading audio',
        percent: Math.min(76, 15 + Math.round((got / total) * 61)),
      });
    }
  }

  const encrypted = Buffer.concat(chunks);
  if (total && encrypted.length !== total) {
    throw new Error('The download stopped early. Try again.');
  }

  progress({ phase: 'Decrypting', percent: 80 });
  const decipher = crypto.createDecipheriv(
    key.length === 32 ? 'aes-256-ctr' : 'aes-128-ctr',
    key,
    iv
  );
  const audio = Buffer.concat([decipher.update(encrypted), decipher.final()]);

  if (audio.length !== encrypted.length) {
    throw new Error('The audio did not decrypt correctly.');
  }
  if (audio.subarray(4, 8).toString('latin1') !== 'ftyp') {
    throw new Error(
      'The file Suno sent is not audio. Suno may have changed how it sends files.'
    );
  }
  return audio;
}

async function readAsDataUrl(filePath) {
  try {
    const bytes = await fsp.readFile(filePath);
    return `data:image/jpeg;base64,${bytes.toString('base64')}`;
  } catch {
    return null;
  }
}

async function readImageAsDataUrl(filePath) {
  const types = {
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.png': 'image/png',
    '.webp': 'image/webp',
    '.bmp': 'image/bmp',
  };
  try {
    const bytes = await fsp.readFile(filePath);
    const mime = types[path.extname(filePath).toLowerCase()] || 'image/jpeg';
    return `data:${mime};base64,${bytes.toString('base64')}`;
  } catch {
    return null;
  }
}

async function saveCover(coverUrl, coverPath) {
  if (!coverUrl) return { cover: null, coverData: null };
  try {
    const res = await fetch(coverUrl, { headers: { 'user-agent': UA } });
    if (!res.ok) return { cover: null, coverData: null };
    const bytes = Buffer.from(await res.arrayBuffer());
    await fsp.writeFile(coverPath, bytes);
    return { cover: coverPath, coverData: `data:image/jpeg;base64,${bytes.toString('base64')}` };
  } catch {
    return { cover: null, coverData: null };
  }
}

// MP3 conversion keeps the cover art as an ID3 attached picture.
async function convertToMp3(sourcePath, targetPath, coverPath, meta) {
  const ffmpeg = ffmpegPath();
  if (!ffmpeg) throw new Error('The bundled ffmpeg is missing.');

  const tempPath = `${targetPath}.part`;
  const args = ['-hide_banner', '-loglevel', 'error', '-y', '-i', sourcePath];

  if (coverPath && fs.existsSync(coverPath)) {
    args.push(
      '-i', coverPath,
      '-map', '0:a',
      '-map', '1:v',
      '-c:v', 'copy',
      '-id3v2_version', '3',
      '-metadata:s:v', 'title=Album cover',
      '-metadata:s:v', 'comment=Cover (front)'
    );
  } else {
    args.push('-map', '0:a', '-id3v2_version', '3');
  }

  args.push('-c:a', 'libmp3lame', '-b:a', MP3_BITRATE);
  if (meta.title) args.push('-metadata', `title=${meta.title}`);
  if (meta.artist) args.push('-metadata', `artist=${meta.artist}`);
  if (meta.comment) args.push('-metadata', `comment=${meta.comment}`);
  args.push('-f', 'mp3', tempPath);

  try {
    await runProcess(ffmpeg, args);
    const stat = await fsp.stat(tempPath);
    if (!stat.size) throw new Error('ffmpeg wrote an empty file.');
    await fsp.rm(targetPath, { force: true });
    await fsp.rename(tempPath, targetPath);
    return stat.size;
  } catch (error) {
    await fsp.rm(tempPath, { force: true }).catch(() => {});
    throw error;
  }
}

// An MP4 video for Facebook: the cover art on a still frame, with the song
// as AAC audio. The H.264 video and the fast-start layout are what the
// Facebook upload accepts.
async function convertToMp4(audioPath, targetPath, coverPath, meta) {
  const ffmpeg = ffmpegPath();
  if (!ffmpeg) throw new Error('The bundled ffmpeg is missing.');

  const tempPath = `${targetPath}.part`;
  const args = ['-hide_banner', '-loglevel', 'error', '-y'];
  const vf =
    'scale=720:720:force_original_aspect_ratio=decrease,pad=720:720:(ow-iw)/2:(oh-ih)/2:color=black';

  if (coverPath && fs.existsSync(coverPath)) {
    args.push('-loop', '1', '-framerate', '2', '-i', coverPath);
  } else {
    args.push('-f', 'lavfi', '-i', 'color=c=0x1c1730:s=720x720:r=2');
  }

  args.push(
    '-i', audioPath,
    '-map', '0:v:0',
    '-map', '1:a:0',
    '-vf', vf,
    '-c:v', 'libx264',
    '-preset', 'veryfast',
    '-tune', 'stillimage',
    '-pix_fmt', 'yuv420p',
    '-r', '2',
    '-g', '60',
    '-c:a', 'aac',
    '-b:a', MP3_BITRATE,
    '-ar', '44100',
    '-ac', '2',
    '-shortest',
    '-movflags', '+faststart'
  );
  if (meta.title) args.push('-metadata', `title=${meta.title}`);
  if (meta.artist) args.push('-metadata', `artist=${meta.artist}`);
  args.push('-f', 'mp4', tempPath);

  try {
    await runProcess(ffmpeg, args);
    const stat = await fsp.stat(tempPath);
    if (!stat.size) throw new Error('ffmpeg wrote an empty file.');
    await fsp.rm(targetPath, { force: true });
    await fsp.rename(tempPath, targetPath);
    return stat.size;
  } catch (error) {
    await fsp.rm(tempPath, { force: true }).catch(() => {});
    throw error;
  }
}

function isInsmeloLink(input) {
  const text = String(input || '').trim();
  if (!/^https?:\/\//i.test(text)) return false;
  try {
    const url = new URL(text);
    return /(^|\.)insmelo\.com$/i.test(url.hostname);
  } catch {
    return false;
  }
}

// The Insmelo song page is a Next.js page. The song data sits in the flight
// payload that the page sends for its own player. Decode those strings,
// then read the record object that holds audioUrl.
function decodeNextFlight(html) {
  const chunks = [];
  const re = /self\.__next_f\.push\(\[1,("(?:[^"\\]|\\.)*")\]\)/g;
  let m;
  while ((m = re.exec(html))) {
    try {
      chunks.push(JSON.parse(m[1]));
    } catch {}
  }
  return chunks.join('');
}

function extractJsonObject(text, start) {
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }
  return null;
}

function parseInsmeloRecord(html) {
  const flight = decodeNextFlight(html);
  const marker = '"audioUrl":"';
  let at = flight.indexOf(marker);
  while (at !== -1) {
    const tag = flight.lastIndexOf('{"record":', at);
    if (tag !== -1) {
      const start = tag + '{"record":'.length;
      if (flight[start] === '{') {
        const body = extractJsonObject(flight, start);
        if (body) {
          try {
            const record = JSON.parse(body);
            if (record && record.audioUrl) return record;
          } catch {}
        }
      }
    }
    at = flight.indexOf(marker, at + 1);
  }
  return null;
}

// Insmelo gives a plain MP3, so it is saved as it comes. The title, singer
// and cover come from the song page.
async function downloadInsmelo(input, progress, options) {
  const makeMp4 = Boolean(options && options.mp4);
  const withTitle = Boolean(options && options.withTitle);
  const pageUrl = new URL(String(input).trim());
  pageUrl.protocol = 'https:';

  progress({ phase: 'Reading song details', percent: 5 });
  const pageRes = await fetch(pageUrl.toString(), {
    redirect: 'follow',
    headers: { 'user-agent': UA },
  });
  const html = await pageRes.text();
  if (!pageRes.ok) throw new Error(`Insmelo answered ${pageRes.status}.`);

  const record = parseInsmeloRecord(html);
  if (!record) throw new Error('I could not find the song in that Insmelo page.');
  if (record.failed || (record.state && record.state !== 'SUCCEEDED')) {
    throw new Error('Insmelo is still making this song. Try again when it is done.');
  }
  let audioUrl;
  try {
    audioUrl = new URL(String(record.audioUrl));
  } catch {
    throw new Error('Insmelo has no audio file for this song.');
  }
  if (!/^https?:$/.test(audioUrl.protocol)) {
    throw new Error('Insmelo has no audio file for this song.');
  }

  const dir = outDir();
  await fsp.mkdir(dir, { recursive: true });

  const title = record.title || 'song';
  const duration = record.duration ?? null;
  const artist = record.singerName || '';
  const originalBase = sanitize(title);
  let base = originalBase;
  let overwrote = false;

  if (fs.existsSync(path.join(dir, `${base}.mp3`))) {
    const answer = await askExists(title, `${base}.mp3`, options.onExists);
    if (answer === 'cancel') return { cancelled: true, title };
    if (answer === 'rename') base = uniqueBase(dir, base);
    else overwrote = true;
  }

  const mp3Path = path.join(dir, `${base}.mp3`);
  const mp4Path = path.join(dir, `${base}.mp4`);
  const coverPath = path.join(dir, `${base}.jpg`);
  const coverUrl = String(record.imageLargeUrl || record.imageUrl || '');

  const customCover =
    options.coverPath && fs.existsSync(options.coverPath) ? options.coverPath : null;
  let customCoverFile = null;
  if (customCover) {
    progress({ phase: 'Making the cover', percent: 8 });
    customCoverFile = path.join(dir, `${base}.cover.jpg`);
    try {
      await renderCover(customCover, title, customCoverFile, withTitle);
    } catch (error) {
      throw new Error(
        `The cover image could not be used. ${
          error && error.message ? error.message : ''
        }`.trim()
      );
    }
  }

  let mp4File = fs.existsSync(mp4Path) ? mp4Path : null;
  let mp4Size = mp4File ? (await fsp.stat(mp4File)).size : null;
  let mp4Warning = '';
  let coverWarning = '';
  const addMp4 = async (cover) => {
    progress({ phase: 'Making the MP4 video', percent: 96 });
    try {
      mp4Size = await convertToMp4(mp3Path, mp4Path, cover, { title, artist });
      mp4File = mp4Path;
    } catch (error) {
      mp4Warning = `The MP4 copy failed. ${
        error && error.message ? error.message : ''
      }`.trim();
    }
  };

  progress({ phase: 'Downloading audio', percent: 15 });
  const res = await fetch(audioUrl.toString(), {
    headers: { 'user-agent': UA, referer: 'https://insmelo.com/' },
  });
  if (!res.ok) throw new Error(`The audio file did not load (${res.status}).`);

  const total = Number(res.headers.get('content-length')) || 0;
  const chunks = [];
  let got = 0;
  for await (const chunk of res.body) {
    const buf = Buffer.from(chunk);
    chunks.push(buf);
    got += buf.length;
    if (total) {
      progress({
        phase: 'Downloading audio',
        percent: Math.min(76, 15 + Math.round((got / total) * 61)),
      });
    }
  }

  const audio = Buffer.concat(chunks);
  if (total && audio.length !== total) {
    throw new Error('The download stopped early. Try again.');
  }
  const isMp3 =
    audio.subarray(0, 3).toString('latin1') === 'ID3' ||
    (audio[0] === 0xff && (audio[1] & 0xe0) === 0xe0);
  if (!isMp3) throw new Error('Insmelo sent a file that is not an MP3.');

  progress({ phase: 'Saving', percent: 84 });
  const partPath = `${mp3Path}.part`;
  await fsp.writeFile(partPath, audio);
  await fsp.rename(partPath, mp3Path);
  let mp3Size = audio.length;

  if (customCoverFile) {
    progress({ phase: 'Adding the cover', percent: 88 });
    try {
      mp3Size = await addCoverToMp3(mp3Path, mp3Path, customCoverFile, { title, artist });
    } catch (error) {
      coverWarning = `The cover could not be added to the MP3. ${
        error && error.message ? error.message : ''
      }`.trim();
    }
  }

  let cover = null;
  let coverData = null;
  if (customCoverFile) {
    cover = customCoverFile;
    coverData = await readAsDataUrl(customCoverFile);
  } else {
    const saved = await saveCover(coverUrl, coverPath);
    cover = saved.cover;
    coverData = saved.coverData;
  }
  if (makeMp4) await addMp4(cover);
  await fsp.rm(coverPath, { force: true });
  if (customCoverFile) await fsp.rm(customCoverFile, { force: true });
  progress({ phase: 'Done', percent: 100 });
  return {
    saved: true,
    title,
    file: mp3Path,
    size: mp3Size,
    format: 'mp3',
    cover: null,
    coverData,
    lyrics: null,
    duration,
    mp4File,
    mp4Size,
    renamed: base !== originalBase,
    overwrote,
    warning: [coverWarning, mp4Warning].filter(Boolean).join(' ') || undefined,
  };
}

async function downloadTrack(input, progress = () => {}, format = 'mp3', options = {}) {
  const wantMp3 = format === 'mp3';
  const makeMp4 = Boolean(options.mp4);
  const coverText = options.coverText !== false;
  if (isInsmeloLink(input)) {
    return downloadInsmelo(input, progress, {
      mp4: makeMp4,
      coverPath: options.coverPath,
      withTitle: coverText,
      onExists: options.onExists,
    });
  }
  const id = await resolveSongId(input);

  progress({ phase: 'Reading song details', percent: 5 });
  const clip = await getJson(`${API}/clip/${id}`);
  if (clip.status && clip.status !== 'complete') {
    throw new Error('Suno is still making this song. Try again when it is done.');
  }
  const media = Array.isArray(clip.media_urls)
    ? clip.media_urls.find((item) => item && item.url)
    : null;
  if (!media) throw new Error('Suno has no audio file for this song.');

  const dir = outDir();
  await fsp.mkdir(dir, { recursive: true });

  const title = clip.title || id;
  const duration = clip.metadata?.duration ?? null;
  const originalBase = sanitize(title);
  let base = originalBase;
  let overwrote = false;

  // A song with the same name is already in the folder. Ask what to do.
  if (fs.existsSync(path.join(dir, `${base}.mp3`))) {
    const answer = await askExists(title, `${base}.mp3`, options.onExists);
    if (answer === 'cancel') return { cancelled: true, title };
    if (answer === 'rename') base = uniqueBase(dir, base);
    else overwrote = true;
  }

  const m4aPath = path.join(dir, `${base}.m4a`);
  const mp3Path = path.join(dir, `${base}.mp3`);
  const mp4Path = path.join(dir, `${base}.mp4`);
  const coverPath = path.join(dir, `${base}.jpg`);
  const lyricsPath = path.join(dir, `${base}.txt`);

  if (!wantMp3 && fs.existsSync(m4aPath)) {
    const stat = await fsp.stat(m4aPath);
    return {
      saved: false,
      alreadyThere: true,
      title,
      file: m4aPath,
      size: stat.size,
      format: 'm4a',
      coverData: await readAsDataUrl(coverPath),
      duration,
    };
  }

  const customCover =
    options.coverPath && fs.existsSync(options.coverPath) ? options.coverPath : null;
  let customCoverFile = null;
  if (customCover) {
    progress({ phase: 'Making the cover', percent: 12 });
    customCoverFile = path.join(dir, `${base}.cover.jpg`);
    try {
      await renderCover(customCover, title, customCoverFile, coverText);
    } catch (error) {
      throw new Error(
        `The cover image could not be used. ${
          error && error.message ? error.message : ''
        }`.trim()
      );
    }
  }

  let audioSize = null;
  if (fs.existsSync(m4aPath)) {
    audioSize = (await fsp.stat(m4aPath)).size;
  } else {
    const audio = await decryptAudio(id, media.url, progress);
    progress({ phase: 'Saving', percent: 84 });
    const partPath = `${m4aPath}.part`;
    await fsp.writeFile(partPath, audio);
    await fsp.rename(partPath, m4aPath);
    audioSize = audio.length;
  }

  let cover = null;
  let coverData = null;
  if (customCoverFile) {
    cover = customCoverFile;
    coverData = await readAsDataUrl(customCoverFile);
  } else if (fs.existsSync(coverPath)) {
    cover = coverPath;
    coverData = await readAsDataUrl(coverPath);
  } else {
    const saved = await saveCover(clip.image_large_url || clip.image_url, coverPath);
    cover = saved.cover;
    coverData = saved.coverData;
  }

  const lyrics = clip.metadata && clip.metadata.prompt;
  let lyricsFile = null;
  if (lyrics && String(lyrics).trim()) {
    lyricsFile = lyricsPath;
    if (!fs.existsSync(lyricsPath)) {
      const style = clip.metadata.tags ? `Style: ${clip.metadata.tags}\n` : '';
      await fsp.writeFile(lyricsPath, `${title}\n${style}\n${lyrics}\n`, 'utf8');
    }
  }

  if (!wantMp3) {
    if (customCoverFile) {
      await fsp.rm(coverPath, { force: true }).catch(() => {});
      await fsp.rename(customCoverFile, coverPath).catch(() => {});
      if (fs.existsSync(coverPath)) cover = coverPath;
    }
    progress({ phase: 'Done', percent: 100 });
    return {
      saved: true,
      title,
      file: m4aPath,
      size: audioSize,
      format: 'm4a',
      cover,
      coverData,
      lyrics: lyricsFile,
      duration,
    };
  }

  progress({ phase: 'Converting to MP3', percent: 90 });
  try {
    const mp3Size = await convertToMp3(m4aPath, mp3Path, cover, {
      title,
      artist: clip.handle || '',
      comment: `https://suno.com/song/${id}`,
    });

    let mp4File = null;
    let mp4Size = null;
    let mp4Warning = '';
    if (makeMp4) {
      progress({ phase: 'Making the MP4 video', percent: 96 });
      try {
        mp4Size = await convertToMp4(mp3Path, mp4Path, cover, {
          title,
          artist: clip.handle || '',
        });
        mp4File = mp4Path;
      } catch (error) {
        mp4Warning = `The MP4 copy failed. ${
          error && error.message ? error.message : ''
        }`.trim();
      }
    }

    // The MP3 carries the cover in its tags, so the side files are not needed.
    await fsp.rm(m4aPath, { force: true });
    await fsp.rm(coverPath, { force: true });
    await fsp.rm(lyricsPath, { force: true });
    if (customCoverFile) await fsp.rm(customCoverFile, { force: true });
    progress({ phase: 'Done', percent: 100 });
    return {
      saved: true,
      title,
      file: mp3Path,
      size: mp3Size,
      format: 'mp3',
      cover: null,
      coverData,
      lyrics: null,
      duration,
      mp4File,
      mp4Size,
      renamed: base !== originalBase,
      overwrote,
      warning: mp4Warning || undefined,
    };
  } catch (error) {
    // Keep the M4A when the conversion does not work.
    if (customCoverFile) {
      await fsp.rm(coverPath, { force: true }).catch(() => {});
      await fsp.rename(customCoverFile, coverPath).catch(() => {});
      if (fs.existsSync(coverPath)) cover = coverPath;
    }
    progress({ phase: 'Done', percent: 100 });
    return {
      saved: true,
      title,
      file: m4aPath,
      size: audioSize,
      format: 'm4a',
      cover,
      coverData,
      lyrics: lyricsFile,
      duration,
      warning: `The MP3 conversion failed, so the M4A file is saved. ${
        error && error.message ? error.message : ''
      }`.trim(),
    };
  }
}

async function listLibrary() {
  const dir = outDir();
  let names = [];
  try {
    names = await fsp.readdir(dir);
  } catch {
    return { dir, items: [] };
  }

  const items = [];
  for (const name of names) {
    if (!/\.(m4a|mp3)$/i.test(name)) continue;
    const file = path.join(dir, name);
    try {
      const stat = await fsp.stat(file);
      const base = file.replace(/\.(m4a|mp3)$/i, '');
      let cover = null;
      for (const ext of ['.jpg', '.jpeg', '.png']) {
        if (fs.existsSync(base + ext)) {
          cover = await readAsDataUrl(base + ext);
          break;
        }
      }
      items.push({
        name,
        size: stat.size,
        mtime: stat.mtimeMs,
        cover,
        file,
        format: /\.mp3$/i.test(name) ? 'mp3' : 'm4a',
      });
    } catch {}
  }

  items.sort((a, b) => b.mtime - a.mtime);
  return { dir, items };
}

function windowIcon() {
  const roots = [];
  if (process.resourcesPath) roots.push(path.join(process.resourcesPath, 'app', 'assets'));
  roots.push(path.join(__dirname, '..', 'assets'));
  for (const root of roots) {
    for (const name of ['icon.png', 'icon.ico']) {
      const candidate = path.join(root, name);
      if (fs.existsSync(candidate)) return candidate;
    }
  }
  return undefined;
}

function createWindow() {
  const win = new BrowserWindow({
    width: 780,
    height: 760,
    minWidth: 560,
    minHeight: 560,
    backgroundColor: '#101014',
    title: 'SunoDL',
    icon: windowIcon(),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.loadFile(path.join(__dirname, 'ui.html'));
}

ipcMain.handle('download', async (event, payload) => {
  const send = (update) => {
    if (!event.sender.isDestroyed()) event.sender.send('progress', update);
  };
  const link = typeof payload === 'string' ? payload : payload && payload.link;
  const mp4 = typeof payload === 'object' && payload !== null && Boolean(payload.mp4);
  const coverPath =
    typeof payload === 'object' && payload !== null && typeof payload.coverPath === 'string'
      ? payload.coverPath
      : null;
  const coverText =
    typeof payload === 'object' && payload !== null ? payload.coverText : undefined;
  try {
    return await downloadTrack(link, send, 'mp3', { mp4, coverPath, coverText });
  } catch (error) {
    return { error: error && error.message ? error.message : 'Something went wrong.' };
  }
});

ipcMain.handle('library', () => listLibrary());

ipcMain.handle('clipboard:read', () => clipboard.readText());

ipcMain.handle('cover:choose', async (event) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  const result = await dialog.showOpenDialog(win, {
    title: 'Choose a cover image',
    properties: ['openFile'],
    filters: [{ name: 'Images', extensions: ['jpg', 'jpeg', 'png', 'webp', 'bmp'] }],
  });
  if (result.canceled || !result.filePaths[0]) return null;
  const file = result.filePaths[0];
  const dataUrl = await readImageAsDataUrl(file);
  if (!dataUrl) return { error: 'I could not read that image.' };
  return { path: file, dataUrl };
});

ipcMain.handle('settings:get', () => settingsInfo());

ipcMain.handle('settings:choose-folder', async (event) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  const result = await dialog.showOpenDialog(win, {
    title: 'Choose a download folder',
    defaultPath: outDir(),
    properties: ['openDirectory', 'createDirectory'],
  });
  if (!result.canceled && result.filePaths[0]) {
    settings.folder = result.filePaths[0];
    saveSettings();
  }
  return settingsInfo();
});

ipcMain.handle('settings:reset', () => {
  settings.folder = '';
  saveSettings();
  return settingsInfo();
});

ipcMain.handle('open-folder', async (_event, file) => {
  if (typeof file === 'string' && fs.existsSync(file)) {
    shell.showItemInFolder(file);
    return true;
  }
  const dir = outDir();
  await fsp.mkdir(dir, { recursive: true });
  await shell.openPath(dir);
  return true;
});

// Check mode: run the same download path with no window, then exit.
const argv = process.argv.slice(1);
const checkAt = argv.indexOf('--selftest');
if (checkAt !== -1) {
  const target = argv[checkAt + 1] || '';
  app.whenReady().then(async () => {
    loadSettings();
    const lines = [];
    const flag = (name) => {
      const prefix = `${name}=`;
      const joined = argv.find((arg) => arg.startsWith(prefix));
      if (joined) return joined.slice(prefix.length) || null;
      const at = argv.indexOf(name);
      if (at === -1) return null;
      const value = argv[at + 1];
      return value && !value.startsWith('--') ? value : null;
    };
    try {
      const mp4 = argv.includes('--mp4');
      const coverPath = process.env.SUNODL_COVER || flag('--cover');
      const coverText = !['0', 'false', 'no'].includes(
        String(process.env.SUNODL_COVER_TEXT || '').trim().toLowerCase()
      );
      const existAnswer = process.env.SUNODL_ON_EXISTS || flag('--on-exists') || 'cancel';
      const result = await downloadTrack(
        target,
        (update) => lines.push(`${update.percent}% ${update.phase}`),
        'mp3',
        {
          mp4,
          coverPath,
          coverText,
          onExists: async ({ file }) => {
            lines.push(`File exists: ${file}. Answer: ${existAnswer}`);
            return existAnswer;
          },
        }
      );
      lines.push(JSON.stringify({ ok: true, ...result }, null, 2));
    } catch (error) {
      lines.push('ERROR: ' + (error && error.message ? error.message : String(error)));
    }
    const text = lines.join('\n') + '\n';
    try {
      process.stdout.write(text);
    } catch {}
    try {
      await fsp.writeFile(path.join(app.getPath('temp'), 'sunodl-selftest.log'), text);
    } catch {}
    app.exit(0);
  });
} else {
  if (process.platform === 'win32') app.setAppUserModelId('com.sunodl.app');
  app.whenReady().then(() => {
    loadSettings();
    createWindow();
  });
  app.on('window-all-closed', () => app.quit());
}
