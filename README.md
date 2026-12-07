<h1 align="center">MixTaper</h1>

<p align="center">
  <em>A browser cassette recording sequencer: import a playlist, plan the tape, match levels and export WAV.</em>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/frontend-react-20232a?style=flat-square&labelColor=0a0a0a&logo=react&logoColor=white">
  <img src="https://img.shields.io/badge/audio-web%20audio-8a8a8a?style=flat-square&labelColor=0a0a0a">
  <img src="https://img.shields.io/badge/import-spotdl-1db954?style=flat-square&labelColor=0a0a0a">
  <img src="https://img.shields.io/badge/export-wav-c89b6a?style=flat-square&labelColor=0a0a0a">
</p>

---

MixTaper is a browser-based cassette recording sequencer with local Spotify playlist importing powered by [spotDL](https://github.com/spotDL/spotify-downloader).

Use **Add songs** for individual files or **Import folder** to load a naturally sorted local music directory. MixTaper accepts popular browser-decodable formats including MP3, WAV, FLAC, M4A/AAC, OGG/Opus, WebM audio, MP4 audio, and AIFF; codec availability can vary by browser and operating system.

The **Playlist library** stores reusable playlists under `playlists/`. You can create an empty playlist, add local songs, rename the playlist or any song and artist, remove individual songs, delete whole playlists, and send any saved playlist to the cassette sequencer.

## Run locally

```powershell
npm install
npm run setup:spotdl
npm start
```

The React app runs at `http://localhost:3000` and its local playlist API runs at `http://localhost:3001`. On Windows, `start.bat` starts both and opens the studio. Paste a public Spotify playlist URL into **Playlist projects**. MixTaper extracts track titles and artists first, then stores downloaded audio, metadata, and an M3U file under `playlists/<playlist-project>/`.

## Shared mixer and phone recording

The mixer is saved on the host computer under `shared-mixer/` and synchronized across browser tabs and devices. Keep MixTaper running on the host. The studio shows a phone URL using the host's LAN IP; open it on a phone connected to the same trusted Wi-Fi network. The phone plays each side as one continuous MP3 stream with a 1.5-second silent lead-in and the chosen blank gaps between songs, then stops for a physical cassette flip. This avoids locked-screen JavaScript track changes. Local files added to the mixer are copied to the host so another device can play them.

Connect a **wired** phone audio adapter to the cassette deck's **line input**, set the phone's media volume to maximum, then set the deck's record level. The phone view provides a bounded output-strength control, one shared peak-safe gain makeup for both sides (preserving the mixer balance), and a safety limiter for overs. Its EQ and output level are fixed for the duration of a side, so change them before pressing Play. After playback starts, you can lock the phone screen; leave the browser tab open and the host running. Lock-screen playback depends on the phone's browser and operating system, so test a short section before recording a full side. If the deck remains low with record level at maximum, use an adapter or USB audio interface with a stronger line output. The cassette deck's 0 VU reference is an analog calibration and is not the same as digital dBFS. The host and phone must remain on the same network; this LAN service has no account authentication, so use it only on a trusted network.

Use the downloader only for audio you own or are authorized to download. spotDL uses Spotify for metadata and matches tracks to audio available from YouTube.

## Cassette recording controls

- C-30, C-60, C-90, C-100, and C-120 cassette lengths with live Side A/Side B capacity counters.
- Whole-track side planning that never cuts a song at the cassette boundary, plus manual drag-and-drop ordering.
- Tape formulation, deck speed, and noise-reduction notes to match on the physical cassette deck; they do not alter the digital signal.
- Optional realtime seven-band EQ and a conservative −3 dB live-output default, separate from exported-song loudness.
- Original-dynamics mixer level matching uses static gain. Recording WAVs separately match whole-song, K-weighted perceived loudness after EQ and re-check that match after stereo-linked look-ahead peak control.
- Original-speed live playback with a 1.5-second silent lead-in, an adjustable pause between songs, and an automatic stop between Side A and Side B.
- No digital tape simulation: saturation, hiss, wow/flutter, bias, and tape-tone filtering are not added. Recording WAVs use peak limiting for stronger average levels; the phone stream also has a safety limiter for overs after level makeup.
- Real stereo VU meters during live playback and song-boundary previews.
- Full-master WAV export or separate capacity-limited Side A and Side B clean WAV exports.

## Importing and editing the mixer

Use **Add songs** for files or **Import folder** for a folder and its subfolders. Supported formats include MP3, WAV, FLAC, M4A, AAC, OGG, OPUS, and WebM. Import analysis runs one song at a time with progress and a **Cancel import** control; completed songs are kept if cancelled. The mixer retains compact waveform and level data, not every song's decoded audio, to keep large imports from exhausting browser memory.

**Clear mixer** in the top toolbar empties the shared sequencer on all connected screens, without deleting source audio or saved playlists. Each song also has **Remove**. **Undo clear**, **Undo remove**, or **Undo import** restores the preceding mixer on the screen that made the edit; another mixer edit or an update from another device replaces that one-step undo. Undo does not delete copies of audio already stored on the host.

**Rebalance levels** resets manual mixer levels using saved measurements, without decoding the songs again or changing their side/order. It matches the RMS of sustained loud passages (the loudest 20% of overlapping approximately 3.2-second windows, not LUFS) and maximizes the common static level subject to each song's sample peak. This preserves original dynamics, so the most dynamic song can keep live playback quiet. Silence/invalid measurements are left at unity. EQ and the **LIVE OUTPUT** control are separate; positive EQ or manual boosts can create overs.

**Stronger, matched recording WAVs** is on by default. **WAV LOUDNESS** now uses LUFS, with the strongest supported preset (−9 LUFS) selected by default, adjustable down to −18. **Maximum recording preset** restores that setting without resetting the EQ or live volume. Legacy unweighted RMS targets are not misinterpreted as LUFS.

Export analysis follows the stereo/mono ITU-R BS.1770 measurement: K-weighted channel energies, 400 ms overlapping blocks, and absolute/relative gating. It measures the whole audible song after EQ/pan/output processing—not just the loudest 20% of passages—and iteratively checks its perceived average again after smooth, stereo-linked look-ahead limiting. Final sample peaks are held at −2 dBFS for conversion headroom. Quiet intros, musical dynamics, fades and blank song gaps remain; there is no fast automatic volume riding. Higher targets reduce more transients and change original dynamics; this is peak control, not tape saturation. Turn the checkbox off to keep manual song levels and original dynamics with one common final peak-normalizing gain instead. Neither mode changes song order, trims or gaps, and the stronger export does not change the live mixer or phone stream. New matched files have `_Loudness_v2.wav` in their names, distinct from previous exports. A digital sample-peak ceiling is not the cassette deck's analog 0 VU, nor an absolute true-peak guarantee after resampling or MP3 encoding; check the final encoded files and set the deck's record level using a loud section.

The finished render is checked song by song again. If a particularly dynamic song cannot reach the requested target within the peak control, all songs are matched to the strongest common achieved level instead; the completion message reports that actual level. Finished masters remain available through **Save Side A WAV / Save Side B WAV** links until another export or page refresh. These links let you retry a blocked download without rendering again.

**Gap between each song** inserts blank silence between each pair, not at the end of the side. Ten songs have nine gaps: adding one second to the setting costs nine seconds of cassette time. The panel shows each side's total gap time and maximum fitting gap. An oversized gap is rejected with an explanation; it never automatically moves songs. Free-time counters and automatic packing include the 1.5-second live startup silence. Existing saves with mismatched offsets are repaired from the saved gap setting while retaining song sides/order and levels.

Before writing a balanced WAV, the actual rendered song ranges are measured once more. If a track cannot reach the requested preset within the limiter's calibration, the strongest common achieved level is selected and louder songs receive a small down-only correction. The success message reports that achieved level rather than claiming every song hit an unreachable target. No extra decoded playlist is allocated for this verification.

## Available Scripts

This project was bootstrapped with Create React App.

In the project directory, you can run:

### `npm start`

Runs the app in the development mode.\
Open [http://localhost:3000](http://localhost:3000) to view it in your browser.

The page will reload when you make changes.\
You may also see any lint errors in the console.

### `npm test`

Launches the test runner in the interactive watch mode.\
See the section about [running tests](https://facebook.github.io/create-react-app/docs/running-tests) for more information.

### `npm run build`

Builds the app for production to the `build` folder.\
It correctly bundles React in production mode and optimizes the build for the best performance.

The build is minified and the filenames include the hashes.\
Your app is ready to be deployed!

See the section about [deployment](https://facebook.github.io/create-react-app/docs/deployment) for more information.

### `npm run eject`

**Note: this is a one-way operation. Once you `eject`, you can't go back!**

If you aren't satisfied with the build tool and configuration choices, you can `eject` at any time. This command will remove the single build dependency from your project.

Instead, it will copy all the configuration files and the transitive dependencies (webpack, Babel, ESLint, etc) right into your project so you have full control over them. All of the commands except `eject` will still work, but they will point to the copied scripts so you can tweak them. At this point you're on your own.

You don't have to ever use `eject`. The curated feature set is suitable for small and middle deployments, and you shouldn't feel obligated to use this feature. However we understand that this tool wouldn't be useful if you couldn't customize it when you are ready for it.

## Learn More

You can learn more in the [Create React App documentation](https://facebook.github.io/create-react-app/docs/getting-started).

To learn React, check out the [React documentation](https://reactjs.org/).

### Code Splitting

This section has moved here: [https://facebook.github.io/create-react-app/docs/code-splitting](https://facebook.github.io/create-react-app/docs/code-splitting)

### Analyzing the Bundle Size

This section has moved here: [https://facebook.github.io/create-react-app/docs/analyzing-the-bundle-size](https://facebook.github.io/create-react-app/docs/analyzing-the-bundle-size)

### Making a Progressive Web App

This section has moved here: [https://facebook.github.io/create-react-app/docs/making-a-progressive-web-app](https://facebook.github.io/create-react-app/docs/making-a-progressive-web-app)

### Advanced Configuration

This section has moved here: [https://facebook.github.io/create-react-app/docs/advanced-configuration](https://facebook.github.io/create-react-app/docs/advanced-configuration)

### Deployment

This section has moved here: [https://facebook.github.io/create-react-app/docs/deployment](https://facebook.github.io/create-react-app/docs/deployment)

### `npm run build` fails to minify

This section has moved here: [https://facebook.github.io/create-react-app/docs/troubleshooting#npm-run-build-fails-to-minify](https://facebook.github.io/create-react-app/docs/troubleshooting#npm-run-build-fails-to-minify)
