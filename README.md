# Cyberpunk RED Importer (DM Rin Night City Edition)

Import characters and NPCs from cyberpunkred.com (and its mobile apps) into the
DM Rin Night City Edition system (`cyberpunk-red-core-dmrin`) on Foundry VTT v13-v14.

Port of the [Cyberpunk RED Importer](https://github.com/aolkin/cyberpunkred-importer)
by Aaron Olkin (MIT). Not affiliated with R. Talsorian Games or cyberpunkred.com.

## Use
- On cyberpunkred.com, use **Export** on a character to get a 6-character code.
- In Foundry, either:
  - open a Character or Mook sheet and click **Import** in the header, or
  - click **Import cyberpunkred.com** at the top of the Actors sidebar to create a new actor
    (Character for player characters, Mook for NPCs).
- Paste the code, wait for the name to show, then click **Import**.

## What is imported
- Stats, HP and Humanity.
- Skill levels (core skills on the actor).
- Lifepath and contacts (Characters), or notes and alias (NPCs).
- Clothing, armor, gear, programs, weapons, ammo, cyberware and vehicles, matched by name
  against world items and the system's compendiums (core, Black Chrome, DLC). Quick Insert
  is not needed.

## Known limits
- Items that can't be matched are listed at the end; add them by hand.
- Cyberware is added but not installed; install it from the sheet.
- cyberpunkred.com doesn't track max Humanity and Empathy; check both after import.
- Custom skills and custom items are not imported.

## Credits and license
MIT, see `LICENSE`. Original code (c) 2023 Aaron Olkin.
