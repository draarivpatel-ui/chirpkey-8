# ChirpKey-8 Devpost Submission

## Elevator pitch

ChirpKey-8 is an 8-pin ATtiny412 acoustic FSK and capacitive-touch hardware token concept with a live browser workbench for the exact 88-bit air interface. Judges can transmit, degrade, decode, attack, visualize, and audit the frame in the page, then trace the same design through the source-derived PCB, schematic, bill of materials, firmware, Gerbers, and enclosure files.

## Links

- Live Demo: https://aariv.xyz/chirpkey-8/
- Repository: https://github.com/draarivpatel-ui/chirpkey-8

## 60-second judge demo script

1. **0-8 s:** Open the live demo and click `Run 30s Judge Demo` at the top. The page loads the fixed sequence-42 acoustic FSK frame, applies deterministic 8 dB noise and +2% clock drift, and raises the live BER/CRC verdict card immediately.
2. **8-18 s:** Read the card: the drift-plus-noise decode reports exact bit errors, BER, CRC pass, and sequence while the workbench updates the decoded 88-bit frame map, waveform, per-bit Goertzel energy, and 1.6 to 4.4 kHz spectrogram.
3. **18-30 s:** Let the guided sequence reach the attack step. The page jams fixed payload bit 60, shows that exact flip in the BER row, and proves the real CRC-8 decoder rejects the tampered frame before restoring the clean decode at 30 seconds.
4. **30-38 s:** Scroll to `Link-budget and envelope lab`. Choose `Cafe crowd, 0 dB SNR` or `Bit-flip jammer attack` in `Channel preset`; the five-channel comparator reports preamble, sync, CRC-8, margin, and verdict columns.
5. **38-46 s:** Click a cell in the 5 x 5 SNR-by-clock-drift heatmap, then move `Bit inspector`. Point to exact mark-versus-space energies, decision margin, sequence, sync, and CRC details.
6. **46-52 s:** Click `Verify or tamper demo`; the page verifies the untouched brief and rejects the mutated copy. Point to the shared SHA-256 audit digest and the `Copy #ck= share link` state link.
7. **52-60 s:** In `Design explorer`, switch among `PCB layout`, `Schematic`, and `Bill of materials`. Select `U1`, `BZ1`, or `SW1` to trace the same component across footprint, schematic symbol, manufacturer part number, board position, and supplier link, then end on the footer scope statement: `Public identifier transmitter, not a security key. No fabrication, measured acoustics, human work hours or grant approval claimed.`

## Inspiration

Most small hardware tokens depend on higher-pin-count USB microcontrollers even when the goal is only a physical trigger and a short audible data frame. ChirpKey-8 explores the opposite constraint: give every pin of an 8-pin ATtiny412 a deliberate role and make the acoustic link inspectable instead of treating it as a black box.

## What it does

ChirpKey-8 is a compact two-layer PCB and snap-fit enclosure concept built around an ATtiny412-SSNR. The design assigns pins for power, ground, UPDI programming, capacitive touch, a tactile transmit switch, a status LED, and differential push-pull piezo drive. The firmware emits a binary two-tone FSK frame with a preamble, sync byte, public identifier and sequence payload, and CRC-8/SMBUS integrity check.

The browser workbench synthesizes the same frame using the firmware timer math, degrades it with noise, clock drift, replay, or a bit-flip attack, and decodes it with Goertzel symbol detection, symbol-rate tracking, and CRC verification. A deterministic lab compares five channel presets, sweeps a 5 x 5 operating envelope, inspects per-bit margins, exports JSON, CSV, and Markdown briefs with one canonical SHA-256 digest, verifies or rejects tampering, and round-trips state through a strict `#ck=` link.

## How we built it

The hardware pack is generated deterministically by `tools/generate.mjs`: KiCad 8 schematic and PCB files, Gerber X2 and drill outputs, enclosure STEP and STL geometry, BOM CSV and JSON, and CPL data. `firmware/chirpkey8.ino` contains register-level ATtiny412 firmware. `core.js` implements the acoustic protocol, synthesis, noise, attack, decoding, spectrogram, and source parsers. `app.js` renders the workbench and hardware explorer, while `fsk-lab.js` implements the comparator, envelope, digest, export, bookmark, and self-test logic. The static page uses local modules and a self-only CSP.

## Challenges

The main challenge was making claims match evidence. The decoder needed to track clock drift without accepting far-out-of-tolerance carriers, reject corrupted frames even when a CRC-lucky decode appeared plausible, classify preamble damage honestly, and avoid treating noise or scripted attacks as successful transmissions. The hardware side required pin budget discipline, a clear touch-electrode copper keepout, deterministic regenerated artifacts, BOM cross-checks, and explicit statements that no fabrication or bench validation has happened yet.

## Accomplishments

The repository contains the complete editable hardware pack, firmware, enclosure CAD, Gerber archive, BOM, browser workbench, link-budget lab, and source-derived PCB and schematic explorers. The README records 700 automated tests plus 268 link-lab checks covering firmware-to-JavaScript frame parity, degraded acoustic round-trips, drift boundaries, bit corruption classes, Gerber ZIP identity, BOM consistency, digest equality, hostile bookmark input, WCAG contrast, and UI invariants.

## What we learned

A small pin count is a useful design constraint because it forces every interface decision into the open. The acoustic demo also showed that a verifier is most credible when it exposes margins, failure classes, and attack outcomes rather than only showing a pass indicator. Finally, deterministic generation makes review easier, but generated Gerbers and enclosures still need native KiCad ERC and DRC, datasheet footprint review, firmware toolchain verification, current measurement, and physical acoustic testing before fabrication.

## What's next

Run native KiCad 8 ERC and DRC, verify land patterns against current manufacturer datasheets, compile the firmware with the megaTinyCore toolchain and check flash and RAM fit, fabricate a small prototype lot only after review, measure current draw on a current-limited supply, test touch baseline behavior, and validate acoustic transmission and decoding with real microphones in noisy rooms.

## AI-assistance disclosure

The author used AI coding assistance to draft and edit implementation and documentation artifacts. The author reviewed the final code and text, and the verification claims are limited to the automated checks and scope documented in the repository.

## Exact local test command

```bash
npm test
```

`npm test` expands to `node --test test.mjs fsk-lab.test.mjs`. The README also documents `node tools/generate.mjs --check` for deterministic artifact verification and `npm run browser:check` for the Chromium smoke audit when Playwright Chromium is available.
