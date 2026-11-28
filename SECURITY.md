# Security policy

## Reporting a vulnerability

Use the private GitHub Security Advisory form at [Report a vulnerability](https://github.com/draarivpatel-ui/chirpkey-8/security/advisories/new). Do not open a public issue, pull request or discussion with exploit details.

Never include a live secret, token, cookie, private key, victim hostname or proprietary payload in a report. Use synthetic values and redacted transcripts.

## Supported versions

| Version | Status |
| --- | --- |
| latest `main` | Supported |

Security fixes are applied to the latest state of the default branch.

## Scope

This policy covers the static ChirpKey-8 hardware explorer and acoustic workbench, including PCB and enclosure sources, firmware protocol fixtures, deterministic generated artifacts, FSK decoding, bookmark hashes and browser rendering.

In scope:

- A cross-site scripting or HTML injection path through lab state, share links, generated text, hardware metadata or browser rendering.
- A share-link decoder or serialization flaw that bypasses validation, corrupts another lab state or executes attacker-controlled code.
- A generator or export flaw that writes attacker-controlled active content into repository artifacts, JSON, CSV or Markdown output.
- A firmware or receiver validation flaw that accepts attacker-controlled acoustic frames as authentic when the documented CRC and framing checks should reject them.
- A Node test or generator path that allows untrusted input to read or write outside the repository fixture boundary.

Out of scope:

- Browser vulnerabilities, operating system compromise or physical access to the machine.
- Physical damage from assembling, powering or modifying real hardware, including misuse of the PCB, enclosure, battery, programmer or piezo transducer.
- The documented accuracy limits of acoustic simulations and cost estimates, unless a report shows a specific validation or output integrity failure.

## Coordinated disclosure

- Acknowledgment: within 3 business days.
- Initial triage: within 14 calendar days.
- Fix or mitigation target: within 90 calendar days for confirmed reports.
- Coordinated public disclosure: up to 90 days by default, adjusted by mutual agreement when exploitation or user risk requires a different date.
