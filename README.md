# RebellDeck Firmware Configurator v2.0.5

**Professional visual firmware configurator for RebellDeck dual-RP2040/RP2350 macro controllers** — A complete wizard-style desktop application with live hardware preview, multi-architecture support, and self-contained installer.

## Making it work with OBS

The deck is a MIDI device: it sends a CC per fader, a note per button and a CC per keypad key,
and nothing more. What OBS does with those messages is up to obs-midi-mg, and that plugin needs
three things before anything moves.

1. **The device is open.** In OBS: Tools -> obs-midi-mg setup -> Devices. `RebellDeck v2` must
   be listed with its input port open. The OBS log says so plainly:
   `[obs-midi-mg] [MIDI] <RebellDeck v2> Opening input port...`.
2. **A collection with bindings.** The configurator's OBS button exports a profile whose
   bindings already carry the exact channel, CC and note the firmware sends — including the
   Key Map notes, which are not simply base plus index. Import it in the plugin's settings.
3. **An action with a target.** A fader binding exported by 2.0.2 already carries a Volume
   action that follows the fader, and you only have to pick which audio source it drives.
   Buttons and keypad keys are exported as placeholders, because only you know which scene
   each should switch to; pick one and the key starts working.

The deck also announces its identity every two seconds as CC 63 and CC 64 on channel 16 — that
is how the configurator finds it without being asked. Nothing needs to be bound to it.


### Lamps

Each of the six white LEDs mirrors one channel's mute state, and the deck learns that state the
same way it sends it: a note on the button's own number, velocity above zero meaning muted. A
button's lamp therefore needs an **output** binding — the plugin watches the source and sends
that note back. Two things have to be true for that path to exist at all, and both are silent
when they are not:

- the device must be enabled for **output** as well as input in the plugin's Devices list. The
  exported profile now asks for both; a device left input-only receives perfectly and never
  answers, which looks exactly like a broken lamp;
- the binding's condition field must be in list mode with `false` before `true`, so the boolean
  becomes the index zero or one that the velocity is mapped from. A fixed condition stores no
  value at all, the plugin falls back to velocity zero, and the lamp stays dark for ever.

## What's New in v2.0.5

One muted channel lit two lamps. The lamp table was written as one, two, three, one, two,
three — six lamps sharing three channels — so muting the first channel lit lamp one and lamp
four, and channel four never had a lamp of its own. It is now one to one: lamp one follows
channel one, and so on.

Found on the bench the moment the lamps worked at all, and guarded by a case that mutes
channel one and asserts the mask is 0x01 rather than 0x09.

**Flash the master** for this one; the slave is unchanged.

## What's New in v2.0.4

The keypad's sixteen pixels, wired the same way the six white lamps are.

- **Every key gets a lamp companion.** An output binding that watches a source and sends the
  key's own note (or controller, for a keypad mapped to CC) back to the deck, velocity mapped
  from the condition's state. Sixteen extra bindings in an export, source left empty.
- **The strip has to be in the OBS effect** for the per-key state to be drawn at all: in that
  mode each key is green when its state is on and red when it is off. Any other effect owns
  the strip and the state is not shown — that is the firmware's rule, not the plugin's.
- Verified: the profile suite counts one companion per control, checks that keypad companions
  use the Key Map's notes rather than base plus index, and that a CC-mapped keypad puts the
  lamp value in the controller field rather than a velocity that does not exist.

**Reflash both boards** only if you want them to report 2.0.4; the firmware is unchanged.

## What's New in v2.0.3

The lamps. They never lit, because two things were missing and neither announces itself.

- **The device was exported as input-only.** `active` is a bitmask — one input, two output,
  three both — and the export wrote one. The plugin opened the deck's port, took every press,
  and answered nothing. It now asks for both directions.
- **Every button gets a lamp binding.** An output binding that watches the mute of a source and
  sends the button's own note back, velocity zero for unmuted and one hundred twenty-seven for
  muted. The source is left empty, like the press bindings: only you know which source a button
  owns.
- **The condition must be a list, ordered false then true.** A fixed condition stores no value,
  and the plugin quietly falls back to velocity zero while logging "a velocity could not be
  selected". The export writes the list, and the suite fails if that ordering ever changes.
- Verified on the deck: button one toggles alerts, and the first white LED follows the source's
  mute state, read from the board's own telemetry rather than by eye.

**Reflash both boards** only to keep the version stamps together; the firmware is unchanged.

## What's New in v2.0.1

The OBS profile was importing and then doing nothing. Three faults, all in the export.

- **The device name was wrong.** The export hardcoded `RebellDeck v2 MIDI Interface`, a port
  Windows has never enumerated. The plugin matches bindings on the port name, which is the
  firmware's USB product string — `RebellDeck v2`. It is now read from the config, so a
  renamed deck exports its real name and the bindings fire.
- **Faders exported the plugin's placeholder action**, which does nothing at all, instead of
  a Volume action. They now carry Volume with `state: 1`, meaning the level follows the
  incoming value; the plugin's default pins the level to a fixed number, which muted the
  source on the first touch of the fader.
- **The button tooltip promised more than the file did.** It said every binding was
  pre-filled; the honest statement is that every control is *bound*, and each action needs
  one of your own sources or scenes. The README now spells out the three steps, with the
  diagnostic line from the OBS log that proves the deck is being opened.

The deck itself needed no change: it was sending CCs and notes the whole time. Verified by
reading the MIDI stream directly — 110 messages in ten seconds, identity report every two
seconds on channel 16, and `[obs-midi-mg] [MIDI] <RebellDeck v2> Opening input port...` in
the OBS log. Plus 67 master, 19 slave, 17 preset cases, both ARM environments, and the
configurator suite with a new guard that requires every fader binding to carry the Volume
action and follow the incoming value.

**Reflash both boards** only if you want the deck to report 2.0.1; nothing in the firmware
changed.

## v2.0.0

Two point oh, out of beta. Nothing in the firmware changed for this release — forty-two
was the last build with substance in it, and this is the same code with the version stamps
in line: firmware 2.0.0, app 2.0.0.

What the release contains, for the deck on the bench:

- Master and slave firmware for both RP2040 boards, with the on-device menu, the four new
  effects (Wipe, Chase, Sparkle, Breath), a colour picker that reaches the strip, and a
  speed scale that reads the way it is written: 0 slowest, 100 fastest.
- A boot screen that says what it is doing instead of scrolling a line of text.
- Settings editable from the app and kept across a power cycle.
- Per-fader inversion, the diagnostic views, the mixer, and the status screens.
- Windows installer with the firmware bundled, so a deck can be flashed from a machine that
  has never seen a toolchain.

Every suite green: 67 master, 19 slave, 17 preset, both ARM environments, the configurator
suite, and continuous integration on the tagged commit.

The auto-updater is built into the app but deliberately inert here; it comes on in a later
revision.

## What's New in v2.0.0-beta.42

Four things from the bench, three of them defects.

- **A proper boot screen.** The wordmark, a hairline frame, the firmware version and a
  progress bar that reports what it is doing — display, USB, presets, ready. Everything
  static is painted once and only the bar and the status word are rewritten, because a
  boot screen that redraws itself is a boot screen that flickers.
- **The effect speed now reads as a speed.** It was a divisor, so a bigger number meant a
  slower effect; zero divided by zero and was rejected, and anything past 40 was refused
  while the app offered all the way to 127. It is now a percentage, 0 to 100, where zero is
  the slowest the strip goes and a hundred is the fastest — one mapping, `effectPeriodMs`,
  used by the app, the menu, the validator and the strip.
- **The screen stays on.** The idle screensaver is off in every shipped configuration. A
  blanked panel is a burn-in precaution, not a default; re-enable `idle_screensaver` in the
  configurator's features if you want it back.
- **Leaving the menu no longer blends.** The wipe on the way out was inset, so the header
  row and both margins kept their menu pixels under the view. It now clears the panel's
  whole footprint and lets the view's cells repaint into it.
- Verified: 67 master cases, 19 slave (including one that walks every speed and requires the
  period to fall as the number rises), 17 preset, both ARM environments.

**Flash both boards.**

## What's New in v2.0.0-beta.41

Continuous integration had been red for hours, and the fault was real: moving the encoder
into the pin table left three places that read its channels without checking that the
table still named them. An unassigned pin is 255, and reading it is reading past the end
of the pin array — silent garbage on the deck, an aborted run on a compiler with container
assertions.

- **No pin is read unless the table names it.** Setup, re-apply and the edge handler all
  check first. The handler refuses outright when the knob is unassigned, so a stale
  interrupt cannot decode a pin that is no longer a knob.
- **The host stub now checks pin bounds**, so this suite fails the way CI fails instead of
  passing quietly and letting the runner discover it.
- Verified: 67 master cases against the checking stub, both ARM environments, and the
  version stamp at 2.0.41.

Flash the master if you like; the deck behaved the same either way, and this is mostly
about the suite telling the truth.

## What's New in v2.0.0-beta.40

The new effects work, but they could not be saved — and the red message was telling the
truth. The preset store validates an image before writing it, and that validator still
capped the mode at OBS: choosing Wipe, Chase, Sparkle or Breath made the image invalid the
instant it changed, so the store refused to write it.

- **One bound, read everywhere.** `kRgbModeMax` is now the only limit the preset validator,
  the command validator, the slave's clamp, the menu and the app all use.
- **Proved by a case that walks every offered mode** and requires each to save, then sends a
  settings frame with the last mode and requires the deck to acknowledge it as saved rather
  than accepted-but-not-stored.
- Verified: 67 master cases, both ARM environments, and the version stamp at 2.0.40.

Flash the master; the settings themselves were always applied, so nothing needs re-entering.

## What's New in v2.0.0-beta.39

A colour, and four more things to do with it.

- **A colour picker in Deck Settings.** The chosen colour is what Static shows, and the
  base every other effect is built from. It travels over the wire as three seven-bit
  channels and is stretched to the strip's eight bits at the far end.
- **Four new effects, appended to the mode list.** Wipe washes one rotating colour across
  the whole strip; Chase walks a single lit key around the ring; Sparkle drops white sparks
  on a dim wash; Breath fades the whole strip up and down. They take the next numbers after
  OBS, so every preset already stored keeps its mode.
- **Nine modes everywhere.** The on-device menu steps through all of them, the app lists
  all of them, and the validator and the slave's clamp follow the same last value.
- Verified: 66 master cases, including a settings frame that carries a colour and reads it
  back to the precision seven bits allow; 18 slave cases, with the validator boundary
  following the new last mode; both ARM environments; the app suite with its own protocol
  test updated for eleven payload bytes.

**Flash both boards** — the settings payload grew three bytes and the slave learned four
effects.

## What's New in v2.0.0-beta.38

The ARGB strip joins the pin table: move it in the Pin Editor and it lights up on the new
pin without a reflash.

- **The slave is told where the strip is.** The pin packet that already carries faders,
  buttons and the keypad now carries the strip pin as its last byte — last on purpose, so
  a slave that predates it simply never reads it.
- **The driver is re-pointed, not rebuilt.** `setPin` followed by `begin` moves the
  output and re-arms the pin, so there is no second strip object and no heap churn.
- **The I2C link stays a reflash.** That link is how the slave hears the table at all;
  moving it live would cut the wire you are talking over, so the editor keeps that honest
  rather than pretending.
- Verified: 18 slave cases (one new, which moves the strip to GP21 and requires the
  driver to follow and the table to be adopted), 66 master, 17 preset, both ARM
  environments, and the version stamp at 2.0.38.

**Flash both boards** — the packet grew a byte, so master and slave must agree.

## What's New in v2.0.0-beta.37

Diagnostics was the one screen I had left in the old style — you were right to notice. It
now belongs to the same family.

- **Labelled values in a column.** Slave state in its colour, age, I2C error count, worst
  loop time and frame count, each with its label in grey and its value in white.
- **The six fader readings side by side**, raw and mapped, which is where a wiring fault
  actually shows. Buttons as a compact word, then the sixteen keys as a grid.
- **It is still the live page**, so it keeps its pacing and its cached cells: only the
  values that change repaint, and the case still fails if one counter redraws another.
- Verified: 66 master cases and a clean ARM compile, version stamp 2.0.37.

Flash the master. That closes the visual pass on all four screens and the menu.

## What's New in v2.0.0-beta.36

The last two screens take the theme: OBS status and channel detail.

- **Status** leads with the scene in amber at double size, then three wide badges — LIVE,
  REC and MIC — each a titled box with its state in large letters, so it reads across a
  desk. An unknown state says LIVE? and shows dashes rather than pretending. The preset,
  RGB mode and MIDI channel sit under them.
- **Detail** puts the level number at triple size with a meter beside it filled to the same
  value, then the mute state in its colour and a line that says whether the fader is
  following or waiting for pickup.
- **Every value is still a cached cell.** Moving a fader repaints its number and its meter
  and nothing else.
- Verified: 66 master cases, both screens drawing through the same row cache, a clean ARM
  compile, and the version stamp now 2.0.36.

Flash the master. That completes the visual pass; next I would take the strip and the I2C
link into the re-init path, and then cut 2.0.0.

## What's New in v2.0.0-beta.35

The config menu, redrawn for the landscape panel and for reading rather than squinting.

- **A full-width list, seven rows at a time.** The selection is a filled bar with dark ink
  across the whole row, the value sits at the right edge in cyan, and a thin scroll track
  on the right shows where you are in the thirteen entries.
- **The window only moves when it has to.** The highlight scrolls the list when it reaches
  the edge, not before, so the entries stop dancing under the eye.
- **A hint line says what the knob does.** "TURN: SELECT / PRESS: EDIT", and
  "TURN: CHANGE / PRESS: DONE" once you are editing a value.
- **Only the rows that changed repaint.** A detent repaints the row that lost the
  highlight, the row that gained it, and the position counter — a case fails if a
  selection ever redraws the list or clears the screen.
- Verified: 66 master cases and a clean ARM compile.

Flash the master. The status and detail pages are the last two screens to take the new
theme.

## What's New in v2.0.0-beta.34

The deck can now say which build it is running — which it could not before, and that is
why "is the version correct?" had no answer.

- **The patch byte carries the beta number.** Every beta reported 2.0.0 over the wire, so
  neither the app nor anyone holding the deck could tell twenty-six from thirty-three. It
  now reports 2.0.34, and the app's device report shows it.
- **A test keeps the two in step.** `tests/firmware-version.test.cjs` compares
  `rebeldeck_identity.h` against `configurator/package.json` on every run, so a release
  that forgets to stamp the firmware fails the suite.
- Verified: 65 master cases (the identity case now compares against the header rather
  than three literals, so it cannot drift either), the new version test, and a clean ARM
  compile.

After flashing the master, the device report in the app must read **2.0.34**. If it still
reads 2.0.0, the flash did not take — and that is now a fact rather than a suspicion.

## What's New in v2.0.0-beta.33

The mixer is laid out for the panel you actually have — 280 by 240 in landscape, not the
square 240 I designed against. Every position is now derived from the reported width, so
the six channels fill the screen instead of crowding its left side.

- **No fixed width anywhere in the layout.** Columns divide whatever width the panel
  reports, the rule under the header spans it, and the footer sits at its right edge.
- Verified: 65 master cases and a clean ARM compile; the installer carries the change.

Flash the master and look again. Config menu, status and detail follow, each measured
against the same landscape.

## What's New in v2.0.0-beta.32

The first screen of the visual pass: the mixer now reads as a monitor rather than a
diagram.

- **A titled header.** LEVELS at double size with a rule under it, and the channel count
  at the right, so the page announces itself before you read a number.
- **Troughs, not boxes.** Each channel is a rounded channel number, a thin trough, the
  level in figures under it, and one word for the mute state in a coloured box — so the
  colour is a cue rather than the only cue.
- **The value follows the bar.** Moving one fader repaints its number and its bar and
  nothing else, which is the row-cache rule applied to the new layout.
- Verified: 65 master cases — the mixer case now requires that moving a fader prints at
  most one value and never redraws the header — plus a clean ARM compile.

Flash the master. Config menu, status and detail follow in the next betas, one screen at a
time.

## What's New in v2.0.0-beta.31

The deck was booting into diagnostics on its own, and that is why the strip ignored every
effect: in that mode the LEDs are driven by the test pattern, not by the preset. The flag
in the live stream said `self-test` and nothing on the panel said so.

- **One blip is no longer enough.** Diagnostics is entered by holding the knob through
  the boot window; the level was read once, so the first bounce of the push switch at
  power-up was enough to lock the deck into the test pattern for the whole session. It is
  now sampled over the entire window and any release cancels it.
- **A press leaves diagnostics.** Previously the only way out was to power-cycle without
  holding the knob, which is a poor thing to ask of someone whose deck just booted into
  the wrong mode.
- Verified: 65 master cases, two new — a released knob at boot must not enter
  diagnostics while one held through the window must, and a press must leave it — plus
  both ARM environments clean.

Flash the master: this is a master-side decision. If the strip still ignores the effect
after that, look at the live view's `self-test` flag before anything else.

## What's New in v2.0.0-beta.30

One out-of-range field used to make the slave throw away the whole command packet — and
since the mode, the brightness and the key mask all travel in that same packet, a speed
the master allowed froze every one of them at once. That is why the strip could get
brighter and still ignore the effect you picked.

- **The slave clamps instead of dropping.** A power ceiling above 100, a speed below 1 or
  above 40, an unknown mode: each is clamped, and the rest of the command arrives. The
  mode is no longer held hostage by a speed.
- **The app offers the range the deck animates.** Effect speed is 1 to 40 in Deck
  Settings, the same as the on-device menu, so the app cannot send a value the effect
  code treats as out of range.
- Verified: 17 slave cases, one new and one rewritten — a command with a speed of 100
  must still deliver its mode, its brightness and the clamp; the boundary case now walks
  all four byte-valued fields over 0-255 and requires each to be clamped rather than
  fatal — plus 63 master cases and a clean ARM compile of both environments.

**Flash both boards.** The clamping is on the slave, so the slave is the board that
matters here.

## What's New in v2.0.0-beta.29

The aRGB strip now does what you ask it to. With no OBS running, the master was forcing
every preset onto a quiet static colour, so the wheel, the ripple, a chosen static
colour and the effect speed all did nothing — the mode you picked never reached the
slave.

- **Only the OBS mode depends on OBS.** That one mode still degrades to a quiet static
  colour when no feedback has arrived, which is honest: it has nothing to show. Every
  other mode is yours, and its speed travels with it.
- **If the effect looks dim, that is the power ceiling, not the effect.** The ceiling
  defaults to thirty percent of full brightness to keep a seventeen-pixel strip inside
  the USB budget; raise it in Deck Settings and the wheel brightens.
- Verified: 63 master cases, one new, which requires all four modes and the speed to
  reach the slave with no OBS, the OBS mode to fall back without feedback and to be
  obeyed with it, plus a clean ARM compile.

Flash both boards: the firmware changed.

## What's New in v2.0.0-beta.28

The slave faders' invert checkboxes were reading the master's array, so the two boards
looked like one setting: ticking a slave fader showed the master's state, and there was
no way to tell them apart.

- **Each section reads its own board.** The slave block now reads the slave board's
  counts and flags, so F1 on the slave is F1 on the slave.
- **The decoder was never shared.** A generated header with only the master's first fader
  inverted produces `{true, false, false}` for board 0 and `{false, false, false}` for
  board 1, and the host suite was run against both that configuration and the mirror of
  it — all 62 cases green in each — so what reached the deck was always per board. The
  bug was the panel reporting the wrong board's state.
- The three fader cases that assumed a particular wiring now assert the end of travel
  rather than MIDI 127, so the suite can be run against an inverted configuration and
  prove it.
- Verified: 62 firmware cases against the default configuration, against a master-only
  inversion and against a slave-only inversion; a new app test that fails on the old
  panel and passes on this one; a clean ARM compile and the whole app suite.

No firmware behaviour changed, so a reflash is optional — but the app must be updated to
see the fix.

## What's New in v2.0.0-beta.27

The settings the deck's own menu edits can now be edited from the app: MIDI channel,
startup view, display and LED brightness, the power ceiling, the effect and its speed.
A new **Deck Settings** button sits beside the Pin Editor and opens a panel with all
seven.

- **It reads the deck first.** The panel asks what the deck is holding when it opens and
  says so, rather than showing the app's idea of values that someone may have changed
  with the knob.
- **The same rules as the firmware.** Every value is checked before it is sent — channel
  1 to 16, brightness as a percentage, a power ceiling no lower than ten percent — so a
  refusal is explained in the panel instead of arriving as a status code.
- **They stay on the deck.** Sending writes them into the current preset's EEPROM image,
  which is why they are not in the generated headers: a reflash must not undo what you
  tuned. The wire carries brightness as a percentage because a MIDI data byte holds only
  seven bits; the deck converts to its own 0-255.
- Verified: 62 firmware host cases, three new — an accepted frame applies and is
  acknowledged, a corrupted checksum and an impossible channel are refused without
  touching the preset, and the read reply describes what the deck holds — plus a new
  app-side test that pins every control number against `include/rebeldeck_settings.h`,
  the frame byte for byte, the checksum, and the percentage round trip.

Flash both boards: the firmware gained a protocol.

## What's New in v2.0.0-beta.26

Two things: the panel stops whole-screen flicker on all three symptoms reported from the
bench — the splash, the menu over the mixer, and the mixer with every fader at the top —
and a fader can now be inverted individually, from the wizard.

- **Nothing is redrawn unless it changed.** Every region of every view remembers what it
  last drew — a fader's bar, a mute word, a badge, a menu row — and only the regions
  whose text or level actually moved are repainted. Opening the menu no longer clears the
  screen, and the view underneath the panel is not painted at all while the panel is up.
- **The splash clears one band, not the display.** It used to fill the screen on every
  frame to scroll a title, which is the definition of flicker.
- **Per-fader invert, in the wizard.** Each fader section now has one checkbox per fader:
  an inverted fader reads 127 with the slider at the bottom. It is applied before the
  response curve, so the audio taper still describes the travel your hand makes, and it
  is part of the configuration revision — so the deck and the app always agree about what
  a given position should report.
- Verified: 59 master cases — moving one fader must not clear the screen and must print
  no text, the menu must draw without painting the view under it, a scrolling splash may
  only clear its own band, and a fader must follow its own invert flag at both ends of
  its travel — plus a clean ARM compile, and the generator emitting `{true, false, true}`
  for a config that asks for it (revision 0xF2AEA759 against 0x5D6D3595 for the default).

Flash both boards: the firmware changed, and the configuration revision moves only on a board where a fader is actually inverted.

## What's New in v2.0.0-beta.24

Turning the knob back now costs nothing. Six clicks forward and six back used to leave
the deck one detent further on: the corner where the direction reverses spends its first
transition on bounce and hysteresis, so the click after it arrives one quadrant short and
never reaches a whole detent.

- **The corner is measured, not guessed.** The decoder notes when a detent fires and
  which way, and arms a compensation only when a step in the opposite direction starts
  from a detent boundary — never in the middle of a click, where the same sign flip is
  ordinary bounce.
- **Charged once.** The first detent after a reversal costs three quadrants instead of
  four; every detent after it is a full four again.
- Verified: 55 master cases, one new, which simulates the bench exactly — six forward,
  then a reverse click that delivers only three quadrants, then five more — and requires
  the six to cancel, then proves the compensation is spent once and the next click is a
  full four quadrants again. Clean ARM compile.

Flash both boards: the firmware changed.

## What's New in v2.0.0-beta.23

The Diagnostics page stops redrawing what has not changed. Slowing it down helped but
left a flicker, because every band still went black before its text arrived, and almost
none of those values move: the slave age and the frame counter are the only live ones.

- **Each row is compared with what is already on the glass.** A row is cleared and drawn
  only when its text actually differs, so a steady page costs nothing and a single
  counter changing redraws a single small band.
- **The top status strip is cached the same way.** It is drawn on every render of every
  view and is unchanged almost always — flashing it was half of the flicker on this page.
- **The keypad grid redraws only when its sixteen bits move.**
- Verified: 54 master cases, including one that renders the page, then proves a second
  repaint with nothing changed draws nothing at all and clears nothing, and that changing
  one value redraws exactly that one row — plus a clean ARM compile.

Flash both boards: the firmware changed.

## What's New in v2.0.0-beta.22

The Diagnostics page stopped strobing. It was the only page that repainted while
being looked at, and every repaint began by filling the whole view with black before
drawing thirty-odd text runs over a software SPI bus — at thirty times a second.

- **Four refreshes a second, not thirty.** The counters still move while you watch, and
  the picture is now steady enough to read.
- **Cleared row by row, never whole.** Each line clears its own band before it is drawn,
  so there is no black flash between frames and no ghost of a longer number.
- Verified: 53 master cases, two new — the steady-state repaint must not fill the page
  and no clear may cover more than a row band, and a second refresh in the same instant
  must wait its turn while no other view repaints behind the user — plus a clean ARM
  compile. The host stub now records every fill rectangle, which is what makes the first
  of those assertions possible.

Flash both boards: the firmware changed.

## What's New in v2.0.0-beta.21

The knob's push switch now has to mean it. A level read straight from the pin was a
press, and turning a detented knob blips its switch for a few milliseconds as the shaft
wobbles — so the deck invented a click per revolution, and on the Detail page that
clicked the fader number along.

- **Debounced, not filtered.** The level must hold for thirty milliseconds before it
  counts, which is longer than contact bounce and the wobble blip and far shorter than
  any press a finger makes. A blip now changes nothing; a held switch opens the menu and
  steps the channel exactly as before, one pass later.
- **Found by the Pin Editor, not by guessing.** Unassigning the button pin made the
  symptom vanish and re-enabling it brought it back, which put the fault in the button
  read rather than the knob or the wiring — the board was checked for shorts and has
  none.
- Verified: 51 master cases, one new — a five-millisecond blip must not count as a click
  and a held press must still step the channel once — plus a real ARM compile. The
  long-press case now allows for the debounce, and the seed of the pressed state is
  pinned by that same new case.

Flash both boards: the firmware changed.

## What's New in v2.0.0-beta.20

The knob now counts every click it makes, because the edges are decoded where they
happen instead of being sampled once per pass of the main loop.

- **The measurement that found it.** A cue-driven probe lit LED 1 and recorded the
  stream while the knob was turned: ten clicks clockwise and ten back produced three
  counts. One click is four quadrature edges inside two or three milliseconds, and the
  loop spends longer than that drawing the screen, so edges were simply never seen. The
  quadrature state machine was right; it was being asked too rarely.
- **Edge interrupt instead of polling.** Both channels now interrupt on change, the
  handler decodes one quadrature step and accumulates it, and the loop only drains what
  collected. Polling is kept as the fallback for a build without interrupts, which is
  what the host suite uses.
- **A moved knob disarms its old pins.** Otherwise the pin editor could relocate the
  encoder and leave the interrupt armed on the pins it left, counting edges from a wire
  that is no longer connected to anything.
- Verified: 50 master cases — the detent cases now post edges through the handler the
  deck actually registered, and a new case proves a whole detent that happens entirely
  between two passes of the loop still counts — plus 16 slave, 17 preset, the contract,
  and a clean ARM compile. The app-side suites are untouched by this change.

Flash both boards: the firmware changed. The encoder pin groups still apply without a
reflash, and now they re-arm the interrupt when they move.

## What's New in v2.0.0-beta.19

The encoder and the three master faders now move with the pin table, the moment the
deck accepts it — no reflash.

- **They read the table, not the compile-time constants.** Both were still wired to the
  pins baked into the headers, so a swap on the carrier was stored, acknowledged and
  then ignored by the very code that reads them. The fader scan and the knob's
  quadrature read now ask the stored table each pass, and an accepted write re-points
  them in the same breath as the lamps.
- **An unassigned pin is skipped, not read.** Pin 255 answers garbage on the ADC and
  LOW forever on the encoder channels, and the quadrature table turns a constant LOW
  into endless rotation in one direction — a knob that was never fitted would have
  walked through every view on its own. Both paths now refuse to run without a pin.
- **The calibration stays with the fader, not the pin.** Moving a fader to another
  GP keeps its measured minimum and maximum, because those belong to the slider.
- Verified: 49 master cases, two new — a moved fader reads its new pin and ignores the
  one it left, and a moved encoder moves the view while an unassigned one moves
  nothing — plus 16 slave, 17 preset, the capability contract, the feature-flag suite,
  the whole configurator suite, and a real ARM compile of both environments.
- Still "after reflash": the display's SPI pins, both WS2812 strips, and the I2C link.
  The groups in the Pin Editor say so, and only those three sentences remain true.

## What's New in v2.0.0-beta.18

The editor can now **ask the deck** what it is driving, instead of showing your
configuration and calling it the truth.

- **The bug this fixes.** Close the editor after sending a swap and it reopened showing
  the configuration's pins while the deck kept the swapped ones — and because the panel
  then already showed the values you wanted, sending them again changed nothing. The
  panel was describing a different board from the one it claimed to describe.
- **A read command.** The deck answers `BF 45 7F` with a start marker and its 52-byte
  table, one control change per byte. The editor asks on open, shows where the values
  came from — "from deck" in green, "from config" in amber if the deck did not answer —
  and has a Read button to ask again.
- **The answer is checked.** A table that fails its own checksum is refused rather than
  displayed, so a garbled read cannot make the panel lie in the opposite direction.
- Verified: 47 master cases, one new — the deck is asked and its answer decodes to the
  table it is really driving, swap included — plus the app tests round-tripping the
  payload through encode and decode, refusing a corrupted answer, and checking the read
  control does not collide with the write or the acknowledgement. 16 slave, 17 preset,
  the contract and the whole configurator suite.

Flash both boards: the deck gained a command.

## What's New in v2.0.0-beta.17

The pin table was being sent in the wrong order, and the deck said so.

- **The app's field list did not match `struct PinTable`.** It listed board 0's faders,
  then the slave's faders, then both sets of LEDs; the firmware stores board 0's faders,
  board 0's LEDs, the strip, and only then board 1. Sending a table built from the wrong
  order meant the deck read LED pins as strip and slave-fader pins, found the collisions
  that produced, and refused it as a bad pin — which is why swapping pins 6 and 7 "did
  nothing". The deck was right; the app was describing a different board.
- **Corrected in all three places that must agree**: the app's field list, the app's
  revision calculation, and the generator's, so what is hashed is what is sent.
- **A test now reads the order out of `rebeldeck_types.h` itself** and compares it to the
  app's list, name for name, so a hand-written order can never drift from the firmware's
  declaration again. That is the guard that would have caught this before the bench did.
- The shipped configuration revision moves to 0x5D6D3595, because the table it hashes is
  now the real one.
- Verified: the corrected table is accepted by the deck on the bench — status 0 — and so
  is the swapped one, with the old firmware still running. 46 master, 16 slave, 17 preset,
  the contract, and the whole configurator suite.

Flash both boards: the revision moved, and the deck re-seeds its table on the first boot
of the new build.

## What's New in v2.0.0-beta.16

The pin write never actually reached the deck. Now it does — a transport fix, found on
the bench.

- **A host-to-device SysEx is not delivered reliably on Windows either.** The probe sent
  a pin write and got no answer, and the reason was twofold: the firmware counted the
  frame's F7 terminator as payload, so every real write was one byte too long, and the
  prefix had to appear in the first two bytes when the transport can shift it further.
  The host tests had only ever fed the payload, never a frame as it arrives.
- **So the table also travels as channel messages** — 54 short messages: a start, one
  control change per payload byte, an end that is what asks the deck to apply it. Control
  changes demonstrably work in both directions on this hardware; SysEx does not. The app
  now sends this form, paced rather than burst, and the firmware still accepts SysEx
  where it survives (macOS, Linux) with the prefix tolerated anywhere in the first four
  bytes.
- **A pin write also works on a build with MIDI input switched off**, because repairing
  a misconfigured deck is configuration, not performance.
- Verified: 46 master cases — two new ones feed a *real* frame, terminator and all, and
  a doubled F0, and drive the whole table through the control-message path including a
  short frame being refused — plus 16 slave, 17 preset, the contract, and the app suite
  with the control-message framing pinned to the same payload bytes as the SysEx frame.

Flash both boards: this release changes the firmware as well as the app.

## What's New in v2.0.0-beta.15

The pin editor moves out of Live View, where it never belonged.

- **A "Pin Editor" button in the footer**, beside undo and redo — visible from every step,
  which is where changing what the deck drives actually belongs.
- **It opens in a dialog**, not a page: Escape closes it, a click on the backdrop closes
  it, and the dialog scrolls rather than the page, so the footer cannot end up hidden
  beneath it.
- Live View keeps the monitor and loses the editor, so the panel that watches the deck is
  no longer also the panel that changes it.

Verified on the running app: the footer button is present and labelled, Live View holds
no pin selects any more, the dialog opens with all 46 selects under the right label, and
Escape dismisses it. Typecheck clean, all thirteen test files green.

## What's New in v2.0.0-beta.14

The pin editor: the wizard can now change what the deck is driving, without a reflash.

- **A pin assignment panel in Live View.** Every pin the firmware stores, in the order it
  stores them, grouped by component and edited in place — 46 fields across both boards.
  The values start from your configuration, so the panel opens showing what the deck
  should be doing.
- **The same rules as the firmware, checked before anything is sent.** Pins 0-29, faders
  only on GP26-29 (the four ADC pins), nothing twice on one board — and a stale
  configuration revision is refused with an explanation rather than a mystery. Every
  complaint is shown at once, and the send button stays disabled until the table is one
  the deck would accept.
- **The deck answers; the app does not assume.** The write goes out as the SysEx frame
  the firmware expects, and the status comes back as the control-change repeat the
  firmware sends because Windows mangles device-to-host SysEx. Accept, bad pin, bad
  checksum, wrong revision — each is reported in words.
- **Honest about what takes effect now.** Six white LEDs, the slave's faders, buttons and
  keypad matrix are re-pointed the moment the table is accepted. The display, encoder,
  strip and I2C link are accepted and stored but only take effect after a reflash, and
  each group says which of the two it is. The slave's discrete LED pins are marked as
  not driven at all, because the firmware drives the strip instead.
- **"Into config" writes it back**, so the next flash keeps it, and the revision changes
  with the pins.
- Verified: a new host test pins the frame byte for byte for all four shipped
  configurations — prefix, five 7-bit revision bytes, 0x7F for an unassigned pin, XOR
  checksum, the whole table round-tripping — plus one refusal per rule, both shapes of
  the acknowledgement, the write-back, and the existing suite.

## What's New in v2.0.0-beta.13

The default wiring was wrong, and correcting it exposed a much worse bug.

- **The master board's defaults now match the board.** Display: CS on GP13, DC on
  GP14, RES on GP15, SCK on GP18, MOSI on GP19, BLK on GP12 — the same set the slave
  board already used, because it is the same carrier. The six white LEDs move to
  GP6–GP11. Encoder and faders are unchanged.
- **The config revision now covers the pin table.** It only ever covered what seeded
  the MIDI maps, so a reflash with rewired pins left the old table in EEPROM and the
  deck kept driving pins that were no longer connected — silently, because everything
  else about the board looked fine. The revision is a CRC over the 46-byte table as
  well now, so a pin change re-seeds it on the next boot, exactly like a mapping
  change does.
- **Both implementations stay in step.** The app computes the revision itself; the two
  are pinned against each other for every shipped configuration, and the shipped
  dual_pico revision moved from 0x294F7CA9 to 0xE6EE8C30. A test now also asserts that
  moving a display pin changes the revision, which is the guard that was missing.
- **A stale test literal, fixed.** The defaults test used to change CS to 13 to prove
  the comparison notices a pin move — which is now the default, so it would have
  proved nothing for ever. It derives the probe from the current value instead.
- Verified: 44 master, 16 slave, 17 preset, the capability contract, the four shipped
  default configurations against the wizard, and the whole configurator suite.

## What's New in v2.0.0-beta.12

The pin table reaches board one.

- **Board 1 obeys the table now.** Faders, buttons and the keypad matrix are pinned
  from the stored table, not the generated headers. The master packs board one's
  seventeen pins into a twenty-byte Wire packet and sends it whenever the slave's
  echoed signature disagrees with its own; the slave validates it with the same rules
  the master applies, re-pins the inputs and pull-ups, and only then reports the new
  signature — so a refused table is never half-installed, and the master keeps
  re-sending until one is accepted.
- **Dispatch by length.** Ten bytes is still a command, twenty is a pin table, twelve
  comes back. Static asserts in all three host suites now pin those lengths down.
- **A wire-format bug surfaced on the way.** The host suites compile with MSVC, which
  ignores GNU's packed attribute: the packet structs were packed in the firmware and
  unpacked in the tests, and only the ABI asserts noticed. They are packed with pragmas
  on both sides now, and the preset suite refuses a stray attribute rather than silently
  agreeing with a different layout.
- **Still compile-time:** the WS2812 output (a strip cannot be moved to another pin
  without rebuilding it) and the display's SPI pins.
- Verified: 44 master cases, 16 slave cases — three of them new: a table re-points the
  buttons and the old pins are no longer polled, five kinds of bad packet are refused
  and never applied, and the state packet echoes the signature so the transfer can stop
  — plus 17 preset, the capability contract and the whole configurator suite.

## What's New in v2.0.0-beta.11

The pin write now has an answer you can actually hear on Windows.

- **The acknowledgement travels twice.** A SysEx reply is the complete answer, but a
  device-to-host SysEx is routinely mangled before it reaches a Windows port — the same
  fault the identity report has a fallback for. So the status is also repeated three
  times as a control change, and the host takes whichever arrives first.
- **A bench self-test.** `python scripts/probe-deck-midi.py --pin-write-selftest` sends
  a pin write carrying a revision the deck must refuse, and reports what came back —
  framing, checksum, decode, validation and the acknowledgement, proved over a real USB
  MIDI port without touching a single pin.
- No behaviour change on the deck itself: same pins, same table, same lamps.
- Verified: 43 master host cases (one of them now asserting the control-change repeat),
  13 slave, 17 preset, the capability contract and the whole configurator suite.

## What's New in v2.0.0-beta.10

Second phase of runtime pins: the deck **drives the white LEDs from the stored table**,
and accepts a new table over SysEx.

- **The table is live, not just stored.** The six lamps are set up from EEPROM instead
  of the generated constants — at boot, and again whenever a table is accepted. An
  unassigned pin is skipped rather than written: on this hardware a write to a pin that
  does not exist reads back as a held switch, which is how the phantom keypad started.
- **A write protocol.** `F0 7D 52 44 10 <revision ×5> <46 pins> <checksum> F7`,
  acknowledged with `0x11` and a status byte. Refused, never repaired: a pin outside
  GP0–29, a fader outside GP26–29 (the only ADC pins), a duplicate on one board, a
  stale config revision, or a bad checksum. Nothing is stored until the whole table has
  been accepted.
- **The revision travels in five 7-bit bytes**, because four carry only 28 bits and the
  config CRC uses all 32 — the top four bits were being silently dropped. A host test
  caught that before any board did.
- Still compile-time only: buttons, keypad, strip, faders, encoder, I²C and the
  display. The slave needs its Wire frame to change shape before its pins can move.
- Verified: 43 master host cases, three of them new — a table is accepted, stored and
  the new lamp pin is actually driven; five kinds of bad table are refused with the
  right status and nothing stored; the 255-to-0x7F wire encoding round-trips exactly —
  plus 13 slave, 17 preset, the capability contract (which now declares the pin-write
  phase) and the whole configurator suite.

## What's New in v2.0.0-beta.9

First phase of the last v2.0 feature: **the deck now stores its own pin table.**

- **Preset layout 4.** The EEPROM image grows by a 46-byte pin table — both boards in
  one table, because only the master carries the presets — plus its own checksum,
  placed before the config revision so the version 3 prefix stays byte-identical. A
  verified version 3 image migrates by an append: presets, custom MIDI maps and the
  stored revision carry over untouched, and the table is seeded from the generated
  headers, which remain the compile-time truth.
- **Nothing is trusted blindly.** A table that fails its own checksum is re-seeded from
  the headers rather than believed — a bit flip there looks exactly like a wrong pin.
  Regenerating the configuration re-seeds it too, because reflashing is the user saying
  "these are the pins now". The firmware can also reset the table to the built-in pins
  on demand.
- **No behaviour change yet.** This phase is storage and migration only; the firmware
  still drives the compile-time pins. The re-initialisation path and the app-side
  transfer come next, easiest hardware first — LEDs, strip, buttons and keypad, then
  faders, then the encoder, then I²C, and the display last.
- Verified: 17 preset host cases, three of them new — a version 3 image migrates with
  its presets and custom maps intact, a damaged table is re-seeded while the presets
  survive, and a reset takes the compile-time table and holds it across a reboot —
  plus 40 master, 13 slave and the capability contract.

## What's New in v2.0.0-beta.8

One fix on top of the updater, found the moment it was pointed at the real feed: a
failure arrives as a GitHub error with every response header attached, which is
unreadable and unhelpful. The dialog now says what happened in one sentence — for
instance that the releases sit in a private repository the app cannot read without
credentials — and keeps the raw text out of the user's face.

**Updates are manual until this repository is public.** `electron-updater` reads a
GitHub release feed anonymously, and a private repository answers 404 to that, so the
check cannot succeed. That is a deliberate, temporary state: download the installer
from the Releases page and run it over the old one. The moment the repository (or a
public feed) is reachable, the same dialog starts working with no further change.

## What's New in v2.0.0-beta.7

The fourth v2.0 feature: **the app updates itself**.

- **Click the version in the title bar.** It opens About, which shows the build you are
  running, whether a newer one exists, and a button to download it. A check also runs
  by itself eight seconds after launch. Nothing is downloaded until you ask — a 105 MB
  fetch on a metered connection is your decision — and nothing restarts until you say
  so; the update installs when you press Restart and install.
- **Honest about signing.** There is no code-signing certificate, so the first install
  meets SmartScreen. Updates are verified by the sha512 published in `latest.yml`, not
  by a publisher, and the dialog says exactly that rather than implying a signature
  that does not exist.
- **The release now carries `latest.yml`** — without it an installed app has nothing to
  compare itself against, so every release from here attaches it alongside the
  installer.

## What's New in v2.0.0-beta.6

The third v2.0 feature is finished: the prebuilt UF2 option is gone, replaced by the
recovery path you have now used on the carrier.

- **No shipped firmware images.** The prebuilt card, its match guard, the per-example
  image set and the script that built them are deleted. Build & Flash compiles the
  configuration on screen; Restore known-good build compiles the one the app ships.
  Both use the bundled toolchain, so neither can be stale, and there is no longer a
  second way for the app to flash something other than what you are looking at.
- **The deck report keeps its own card** on the Build step. Reading what a deck is
  running has nothing to do with flashing it, and it is the first thing to reach for
  when one misbehaves.
- Verified: the built renderer shows no prebuilt control and no call to a UF2 handler
  on either side of the bridge, the installer carries no `resources/uf2`, and the
  release test refuses a reappearance of any of it — the card, the bridge method, the
  image folder or the build script. Every suite green, the Build step measured with no
  clipping at 1024.

## What's New in v2.0.0-beta.5

One layout fix. The text-size buttons sat behind the window's minimise, maximise and
close buttons: the app draws its own title bar, and it had no idea Windows reserves
the top-right corner for those three. The header now asks Chromium how wide the
draggable area is (`env(titlebar-area-width)`) and pads itself by exactly the
difference plus eight pixels, so the row ends clear of them — and because that value
follows the zoom factor, it still holds at 130% text. Verified on the real window at
1280 and 1024 wide and at 130%: the controls end eight pixels before the strip in every
case. `tests/titlebar-clearance.test.cjs` pins the wiring, including that the fallback
is not a guessed pixel width.

## What's New in v2.0.0-beta.4

Two things the bare carrier asked for, both of which only became visible because the
live view shows what the deck sees.

- **Lamp test in the Live View.** The six white LEDs mirror fader-mute state, one per
  fader, so a carrier with no faders can never demonstrate them. The LED card now has
  a Lamp test row — press 1 to 6 to light one lamp and prove its position, All for the
  row, Off to hand them back. The deck drives the outputs directly and holds the
  pattern only inside its telemetry lease, so closing the panel, or losing the app,
  puts the normal mapping back within 1.5 seconds. The snapshot advertises the command
  in a flag, so the panel offers the row only on a deck that answers it, and says so
  plainly when the firmware predates it.
- **An absent keypad no longer reports sixteen keys held.** The slave scanned the
  keypad pins on every loop whether or not one was fitted; with the keypad out of the
  configuration those pins are the 255 sentinel, and digitalRead(255) answers LOW, so
  every key read as pressed — a phantom keypad on a carrier with none, and a live view
  that teaches people to ignore it. The scan is now gated on the keypad being part of
  the build and skips unassigned rows and columns. Switch the keypad off in the wizard
  and the panel shows sixteen quiet keys.
- Verified: 40 master host cases, four of them new — the lamps follow the mask bit for
  bit, the test is leased, a wider mask clamps to six, and the snapshot advertises the
  command — plus 13 slave cases, and a keypad-less build of the same suite (10 cases
  including the gate) compiled by flipping the feature flag. The panel's row was driven
  against a simulated deck: pressing 3 lit lamp three, All lit six, Off cleared them.
  Measured clean at 1024, 1280 and 1440 and at 130% text.
- **Reflash required** to get either change onto the board.

## What's New in v2.0.0-beta.3

The first half of the third v2.0 feature: **a recovery path**, which the prebuilt
UF2 option will be removed in favour of once it has been proved on the carrier.

- **"Restore known-good build" on the Build & Flash step.** One click generates
  headers from the configuration this app ships and compiles and flashes them with
  the bundled toolchain. No shipped binary, so it cannot go stale, and no Python or
  PlatformIO to install. On a machine that has never picked a firmware folder it
  prepares the bundled firmware copy by itself, so it works on a fresh install.
- **Deliberately not gated by the wizard.** A pin conflict or a failing validation
  does not disable it, because the whole point is that it works when the
  configuration on screen is what left the board silent. If the board comes back,
  the fault was in the configuration; if it does not, it is hardware. Your own pin
  map is built again afterwards.
- **The prebuilt UF2 card is still here for one more beta.** It is removed, along
  with the match guard and `build-resources/uf2`, only after this recovery has been
  proved on the carrier — the sequencing the roadmap agreed.
- Verified: the button clicked against a stubbed bridge generates from
  `contract/default-configs/dual_pico.json`, writes all five headers, prepares the
  bundled firmware and runs build and upload for master and slave in that order;
  every shipped default configuration validates, which is what makes "known-good"
  true; the card measures clean at 1024, 1280 and 1440 at both 100% and 130% text,
  and the button holds 9.4:1 contrast.

## What's New in v2.0.0-beta.2

The second of the five v2.0 features: **the live view**, and the contract bump it
required.

- **The deck now reports what it sees, ten times a second.** The wizard knows what a
  build *should* send; only the board knows which switch it actually read. The new Live
  View step shows the deck's own strip buttons, 4×4 keypad, six faders, encoder detents
  and white LEDs, plus slave link, self-test, menu and OBS state — so a key that lights
  its LED but never sends its note is visible as exactly that, instead of looking
  identical to a key that was never pressed.
- **The stream is leased, not switched on.** The app asks, and refreshes every 500 ms
  while the panel is open; the deck stops on its own 1.5 s after the last request. A
  crashed or closed app cannot leave the board filling the USB endpoint — the failure
  that used to truncate the identity reply.
- **Contract 2, refused cleanly.** Telemetry is additive, so the app/firmware contract
  moves to version 2 in one place and every side agrees: the generator emits it, the
  firmware asserts it at compile time and reports it, the app refuses a deck that
  predates it with a reason rather than an empty panel. **A board flashed before this
  release reports contract 1 and must be rebuilt and flashed once** — after that the
  live view works.
- Verified: 36 firmware host tests (11 new, covering the lease, the payload, self-test
  and the "not our channel" case), all nine feature-flag builds, both PlatformIO
  environments compiled from every shipped example, and the panel measured at 12
  zoom/window combinations with nothing clipped or overflowing.

## What's New in v2.0.0-beta.1

The first of the five v2.0 features. Nothing about the generated headers or the
firmware has changed, so this beta produces byte-identical firmware to v1.9.13;
the 1.9.x line stays installable alongside it.

- **Text size is adjustable — 90, 100, 115 or 130 percent.** The whole window is
  zoomed rather than re-typeset: Chromium's zoom factor scales layout, text and hit
  targets together, which is what Ctrl+= does in a browser and what this UI, full of
  fixed pixel sizes, could adopt without reworking its type scale. The control sits
  in the title bar and the sizes are also on Ctrl+=, Ctrl+- and Ctrl+0. The choice is
  saved per Windows user in `ui-settings.json` in the app's data directory, applied
  before the first paint so the window never opens at one size and jumps to another.
- **Measured at the extremes, not eyeballed.** All thirteen steps were rendered at
  1440, 1280 and 1024-pixel windows at each of the four sizes — 156 layouts — and
  every one has zero clipped elements and zero horizontal overflow. The sidebar gives
  way below 960 CSS pixels, which is what a 1024-pixel window becomes at 130 percent;
  step-to-step navigation stays in the footer so nothing becomes unreachable.
- **The title bar shows the version it is actually running**, read from the main
  process, so a screenshot of a beta identifies itself.
- Still to come in the v2.0 line: the live view / test panel, removing the prebuilt
  UF2 option in favour of a tested recovery, the auto-updater, and runtime pin
  editing. The firmware/app contract was still version 1 at this point; it moved to 2 with
  the live view in beta.2, the first feature that needs the deck to send something new.

## What's New in v1.9.13

- **Documentation only** — the binary is functionally identical to v1.9.12. This
  records what the last twelve releases actually fixed, because the story matters
  more than the diff: the device report now works on a real board end to end.

## What's New in v1.9.12

- **The app computes the configuration revision itself.** Asking
  `generator/cli.py` for it made a packaged app depend on an interpreter, on a path
  inside its own installer and on an IPC round trip, which failed with a path error
  the user could do nothing about. `lib/config-revision.ts` reproduces the CRC exactly
  — same values, same order, and Python's `str()` for the booleans the MIDI mappings
  carry — and `tests/config-revision.test.cjs` asserts it agrees with the generator for
  every shipped configuration, and pins the revision a real deck reported: `0x294F7CA9`.

## What's New in v1.9.10

- **The installer was packaging a renderer from hours earlier.** `build:installer`
  never ran `electron-vite build`, so electron-builder shipped whatever sat in `out/`
  — the same panel, with the same wording, release after release, while the fixes were
  only ever in source. It now builds the renderer first, and
  `scripts/assert-fresh-renderer.mjs` refuses to package when any renderer source is
  newer than the bundle, naming the file that is newer.

## What's New in v1.9.9

- **The deck reports itself as plain channel messages as well as SysEx.** On Windows
  the SysEx reply arrives as a malformed short message — the revision bytes delivered
  as if they were note-ons — so the deck now also sends the same ten bytes as control
  changes: `CC 63 127` starts a report, then two nibbles per byte on `CC 64`, on
  channel 16. The app decodes either form and takes whichever arrives.
- **The announcement no longer depends on application state.** It lived in `syncMidi`,
  which returns early in self-test mode, so the channel that exists to report the
  deck's condition was silenced by the fault it was meant to report. It now runs from
  the loop, every two seconds, whatever the screen is doing.
- Firmware side over v1.9.3 to v1.9.8: the deck reads USB packets and reassembles
  SysEx itself (the transport's byte stream strips the leading `F0`, which is why an
  incoming request could never be parsed), fader updates are capped at one batch per
  ten milliseconds (an unconnected ADC pin was putting seven hundred messages a second
  on the wire and truncating the reply), and a build with no encoder no longer boots
  into diagnostics by reading pin 255 as a held button.

## What's New in v1.9.2

- The identity handshake no longer depends on the MIDI input feature flag. The byte
  pump always runs; the flag decides whether note and CC feedback is applied, in the
  callbacks. A build with `midi_input` off can answer — it is a diagnostic channel,
  not a feature.
- The read waits four seconds and sends four times, which covers a deck that has
  only just enumerated.

## What's New in v1.9.1

- **The deck can tell you what it is running.** A SysEx identity handshake returns
  the firmware version, the contract it was built against, the config revision it
  compiled with, and which behavioural features are compiled in. The Build step
  compares that revision with the one your configuration would produce, so a board
  flashed from an older config says so instead of behaving oddly.
- The firmware side lives in `include/rebeldeck_identity.h` and
  `MasterApp::handleSysEx`; `generator/cli.py --revision-only` prints the revision
  of a config so both sides compare the same CRC.
- The app asks with Web MIDI (no native module), parses the reply with
  `lib/device-report.ts`, and grants only the MIDI permissions in the main process.

## What's New in v1.8.0

- **Template gallery**: the Architecture step offers four complete, generator-validated
  configurations — Camera Switcher, Audio Only, Scene Pad and Bench Rig — instead of
  starting every project from nineteen flags and an empty pin map. Each covers pins,
  components and MIDI together; picking one replaces the draft.
- `node scripts/build-templates.mjs` generates them from the same defaults the app
  ships, validates each through `cli.py` (schema plus pin capabilities), and writes
  both `templates/<id>.json` for CLI users and the bundled module the renderer
  imports. `tests/templates.test.cjs` fails if the two copies drift, if the generator
  rejects one, if a template is identical to a shipped default, or if a single-board
  template claims slave-only hardware.
- Import and template loading now share one merge path, so a partial file cannot
  leave a component undefined.
- The flash preview no longer prints an opaque `pins → empty` line above the per-pin
  changes it already lists.

## What's New in v1.7.0

- **Flash preview**: the Build step now lists what a build would change against the
  shipped image — `features · midi output on → off`, `slave · keypad · row pins 2 8 → 11`
  — instead of only reporting that something differs. Paths read like the wizard,
  arrays are one-based, flags read on/off, and the list is capped so a wholesale
  change does not bury the card. Metadata and preset names are excluded, because
  they do not alter the firmware.
- `lib/config-diff.ts` holds the comparison; `tests/config-diff.test.cjs` pins the
  naming, the on/off rendering, that reordering the Key Map shows per-entry lines,
  that cosmetic edits produce no changes, and that the order is stable between
  renders.

## What's New in v1.6.0

- **The generator refuses pins the silicon cannot use.** A fader outside GP26-29
  reads nothing; GP23-25 are not on the header. Both are rejected with the reason,
  and because the wizard's live validation runs the same pass, the refusal appears
  as a banner before a build can start.
- **The obs-midi-mg export follows the Key Map.** It used to write base-note
  arithmetic, so a project with per-key notes imported bindings that never fired.
  It now carries the configured notes, with the old arithmetic only as a fallback.
- `tests/obs-profile.test.cjs` guards the file the plugin has to accept: envelope,
  one binding per control, message classes, one-based channels, and the keypad
  following the map. `tests/pin-capabilities.test.cjs` covers the refusals,
  including that a *disabled* component may keep stale pins.
- The two "to be implemented" tables in the OBS section are gone — they described
  what the working export button already does.

## What's New in v1.5.0

- **Key Map**: every keypad key now carries its own MIDI note and its own WS2812
  pixel, edited on a 4x4 grid drawn as the board is wired, with the LED chain
  underneath. Pixel 0 is the sacrificial booster and cannot be assigned; a
  duplicate pixel is an error, a duplicate note a warning.
- The generator emits `kBoard1KeypadNoteMap` and `kBoard1KeypadLedMap`; the
  aggregator aliases the historical `kKeypadNotes` and `kKeyToLedIndex` onto them,
  so the firmware reads the configured map and nothing else changed.
- Both maps feed the config revision, so a reflash re-seeds them into the presets.
- `tests/keypad-map.test.cjs` pins the defaults, the emitted arrays, the fallback
  for configs without maps, and the revision; the firmware's slave suite asserts
  the aliased table reaches the renderer.

## What's New in v1.4.3

- The firmware sources this repo builds now live in `firmware/` as a committed
  snapshot, so the configurator no longer needs a second checkout. Sync with
  `node scripts/sync-firmware.mjs`; `tests/firmware-vendor.test.cjs` fails when
  the snapshot drifts from a local checkout.
- CI builds and tests the firmware from the snapshot: a host-suite job
  (master, slave, preset, capabilities, every feature flag) and a compile job
  that no longer needs a private clone or the `FIRMWARE_TOKEN` secret.

## What's New in v1.3.5

- **Dual-board UF2 flash works.** The flash logic previously recorded the drive letter of the master
  board, so when the slave board was plugged in and received the *same* drive letter (common on
  Windows), the process skipped it — the UI showed "Waiting for the board..." indefinitely. The
  `used` set and drive-letter tracking are gone; each step now simply waits for *any* BOOTSEL drive,
  writes the image, and waits for it to disappear before moving to the next board. This matches the
  physical workflow: plug master, wait, plug slave, wait.

## What's New in v1.3.4

- **The Flash Prebuilt UF2 button works.** The preload exposed the firmware bridge as
  `electron.app.firmware` while the wizard called `electron.firmware`, so pressing either
  **Flash Prebuilt UF2** or **Use Bundled Firmware** threw a `TypeError: cannot read properties
  of undefined` and Step 3's buttons stayed greyed out until restart. The bridge is now
  top-level where the renderer expects it, and `tests/bridge-shape.test.cjs` compares the two
  so the mismatch cannot ship again.
- **The UF2 action has its own state.** It no longer borrows the PlatformIO status: it shows its
  own spinner and label while it waits for the board, reports the result underneath the button,
  and always returns to an enabled state — including when the IPC call itself fails.
- **Clearer flash failures.** The image folder is checked before scanning drives (so a build with
  no prebuilt image says so instead of failing mid-copy), a dual-board flash never writes the
  same board twice, and a board that accepts the file but does not reboot is reported as such.

## What's New in v1.3.3

- **Flash a prebuilt UF2.** Step 3 has a second button that copies the architecture's prebuilt
  image onto a board in BOOTSEL mode instead of running PlatformIO — it waits for the RPI-RP2
  volume, writes the file, and waits for it to disappear, doing each board of a dual build in turn.

## What's New in v1.3.2

- **The bundled firmware is usable.** It ships inside Program Files, where generating headers and
  running PlatformIO both fail with `EPERM`. Selecting it now copies it to the user's application
  data directory first, skipping `.pio` and `__pycache__`, and the wizard works on that copy.

## What's New in v1.3.1

- **Fader response curve.** `master.faders.curve` chooses linear or an audio taper; the master
  faders step has a select for it and the firmware squares the normalised position for the taper,
  which keeps fine control near the bottom of the travel.
  It applies to all presets: per-preset storage needs a fourth EEPROM layout with a version 3
  reader and a migration test, and that is deliberately a separate change rather than a
  half-finished one.

## What's New in v1.3.0

- **Both boards in the preview.** One pin grid per board, filtered to the components that board
  owns and to those that are enabled; the focused board is bright and the other dims.
- **OBS export.** The OBS button writes an obs-midi-mg v3 configuration with every binding and
  message pre-filled, device name included.
- **Preset names.** Four names in Advanced, eleven characters each, carried in the generated
  header as `kPresetNames`; the status view and the Preset Slot menu show them.
- **Diagnostics.** The Diag view reports the worst loop time, a frame count and each master
  fader's raw minimum and maximum.

## What's New in v1.2.3

- **CI compiles for real now.** The `FIRMWARE_TOKEN` secret exists, and this release fixes the
  checker that stood in its way: `check_contract.py --compile` required the five generated
  headers to already be in the firmware's `include/`, which is never true in a fresh clone.
  It now records which headers were absent, swaps them in, builds, and deletes them again
  afterwards, restoring any pre-existing file byte-for-byte.

## What's New in v1.2.2

- **CI on current runners** — checkout, setup-python, setup-node and cache moved to their
  Node 24 releases (v7, v7, v7, v6) and the renderer builds on Node 22, clearing the Node 20
  deprecation annotations.
- A failed firmware clone now says which permission the token is missing instead of dying
  with a bare exit code 128.

## What's New in v1.2.1

- **Select either board in the preview** — the two board cards were display-only; they
  are now clickable (and keyboard focusable), so the slave board can be inspected while
  you are on a master step. Moving to another step reasserts that step's board.

## What's New in v1.2.0

- **Capability contract** — the firmware ships `capabilities.json`; the app reads it
  from the selected firmware folder, shows the contract status, blocks generation on a
  version mismatch, and greys out settings that build does not read.
- **MIDI mapping editor** — encoder, faders, buttons and keypad mappings live in the
  schema. Regenerating writes a config revision, so a reflash re-applies the mappings
  to the stored presets while leaving brightness, RGB and view settings alone.
- **GPIO conflict detection** — checked per board; clashes name the pin and both users
  and block generation. Pins are never reassigned automatically.
- **Undo, redo and autosave** — Ctrl+Z / Ctrl+Shift+Z, and the wizard reopens where you
  left off.
- **Wiring sheet** — one button produces a printable HTML/PDF page with per-board pin
  tables, spare GPIOs, the I2C link and the MIDI map.
- **Bundled firmware** — the installer ships the firmware sources, so Step 2 can use a
  known-good copy instead of asking for a folder.
- **CI** — every push validates the examples against a vendored contract snapshot and
  builds the renderer; with a `FIRMWARE_TOKEN` secret it also compiles the firmware.
- **Housekeeping** — the seven unimplemented feature flags (layers, macros, SysEx, NRPN,
  Bluetooth MIDI, Wi-Fi, fader motorisation) are gone, and the RC values are documented
  as a hardware note rather than a setting.

## What's New in v1.1.1

- **Generator output now compiles against the firmware** — every symbol `include/rebeldeck_config.h`
  expects is emitted (previously ~98 were missing, and float literals were emitted as invalid `10f`)
- **"Generate Headers" actually works in the app** — the IPC spawn handler now writes the config
  to the child's stdin, and the CLI accepts `--config -`
- **All four shipped examples validate and build** — the old flat-format examples were replaced
- **Pin/degree/capacitor labels** — dropdowns now read `GPIO 13`, `0° (Default)`, `0.1 µF`, `10 kΩ`
- **Safer import** — loading a partial or legacy JSON merges onto defaults instead of crashing the wizard

## What's New in v1.1.0

- **Pin Grid Selection**: Visual checkbox grid (28 GPIOs per board) grouped by function — no typing required
- **Display Rotation in Degrees**: Dropdown with 0°, 90°, 180°, 270° — replaces numeric input
- **Pull-up Resistor Settings**: Global pull-up configuration per pin group (SPI, I2C, Buttons, Encoders) in Architecture step
- **Fader Noise Filter**: RC filter capacitor selection (none / 10nF / 100nF / 1µF) with series resistor
- **Architecture Cleanup**: Removed I/O expander variants — only 4 architectures remain (`single_pico`, `dual_pico`, `single_pico2`, `dual_pico2`)
- **Per-Board Configuration**: Master (board 0) and Slave (board 1) configured separately in wizard
- **Schema & Generator**: Added `pullup_global` and `faders.noise_filter` validation; new C++ constants emitted
- **Live Hardware Preview**: Pinout visualization updates in real-time as you configure

---

## Overview

The RebellDeck Firmware Configurator is a professional **Electron + React + TypeScript** desktop application that lets you visually configure every aspect of your RebellDeck hardware — from display and encoder on the master board to keypad, faders, buttons, and WS2812 LEDs on the slave board — then generates production-ready C++ firmware headers and builds/flashes them via bundled PlatformIO.

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                    REBELLDECK FIRMWARE CONFIGURATOR                         │
├─────────────────────────────────────────────────────────────────────────────┤
│                                                                             │
│  ┌──────────────────┐         ┌────────────────────────────────────────┐  │
│  │  STEP WIZARD     │         │  LIVE HARDWARE PREVIEW (Right Panel)   │  │
│  │  ┌────────────┐  │         │  ┌──────────────┐ ┌────────────────┐  │  │
│  │  │ 1.Architecture│◄─┼────────┼─►│ Master Board │ │ Slave Board    │  │  │
│  │  │ 2.Controls  │  │         │  │ • Display    │ │ • Keypad 4×4   │  │  │
│  │  │ 3.I²C/MIDI  │  │         │  │ • Encoder    │ │ • Buttons 8×   │  │  │
│  │  │ 4.Features  │  │         │  │ • Faders 4×  │ │ • Faders 3×    │  │  │
│  │  │ 5.Build     │  │         │  │ • LEDs 8×    │ │ • WS2812 17px  │  │  │
│  │  └────────────┘  │         │  └──────────────┘ └────────────────┘  │  │
│  │                  │         │                                        │  │
│  │ [← Back] [Next →]│         │  Architecture: Dual RP2350             │  │
│  │                  │         │  Controls: 8 enabled                   │  │
│  └──────────────────┘         │  Master: 4  Slave: 3  Expander: 1      │  │
│                               └────────────────────────────────────────┘  │
└─────────────────────────────────────────────────────────────────────────────┘
```

## ✨ Key Features

| Feature | Description |
|---------|-------------|
| **🧙 5-Step Wizard** | Guided flow: Architecture → Controls → I²C/MIDI → Features → Build & Flash |
| **🖥 Live Visual Preview** | Real-time hardware layout on the right — see every control assigned to Master, Slave, or Expander |
| **🎯 Board/Expander Assignment** | Every control chooses its target: Master Board, Slave Board, or I/O Expander (MCP23017/TCA9555) |
| **🏗 6 Architectures** | Single/Dual Pico, Single/Dual Pico 2, with optional I/O Expander |
| **🔧 Full Control Config** | Display (SPI/I2C), Encoder, Faders (slider/rotary/motorized), LEDs, Keypad, Buttons, WS2812 |
| **🎵 MIDI Mapping** | Per-control CC, Note, Pitch Bend, NRPN, Relative/Absolute encoder modes |
| **📺 OBS MIDI-MG Export** | Generate profiles for `obs-midi-mg` plugin with scene/feedback mapping |
| **Self-Contained Installer** | Bundled Python 3.12.8 + PlatformIO 6.2.0 — **no system installs required** |
| **💾 Import/Export JSON** | Save/load complete configurations, share with team, version control |
| **🪟 Draggable Window** | Custom title bar with step indicator, fully draggable |

## Supported Architectures

| ID | Label | MCU | Boards | Chips |
|----|-------|-----|--------|-------|
| `single_pico` | Single RP2040 Pico | RP2040 | 1 | 1 × RP2040 |
| `dual_pico` | Dual RP2040 (Master/Slave) | RP2040 | 2 | 2 × RP2040 |
| `single_pico2` | Single RP2350 Pico 2 | RP2350 | 1 | 1 × RP2350 |
| `dual_pico2` | Dual RP2350 (Master/Slave) | RP2350 | 2 | 2 × RP2350 |

*I/O expander architectures removed in v1.1.0 — use dual architecture for additional I/O*

## Control Types & Targets

| Control | Master | Slave | Description |
|---------|--------|-------|-------------|
| **Display** | ✅ | ❌ | ST7789/ILI9341/SSD1306 via SPI or I2C |
| **Encoder** | ✅ | ❌ | Quadrature with button, MIDI CC/Note |
| **Faders** | ✅ | ✅ | Slider/rotary/motorized, 10/12-bit ADC, RC noise filter (10nF–1µF) |
| **LEDs** | ✅ | ✅ | Simple, PWM, RGB common anode/cathode |
| **Keypad** | ❌ | ✅ | Diode matrix, per-key WS2812, MIDI Note/CC |
| **Buttons** | ❌ | ✅ | Momentary/latching/toggle, LED feedback |
| **WS2812** | ✅ | ✅ | GRB/RGB/BRG/BGR, segments, sacrificial LED |

*Per-board configuration in v1.1.0 — each control assigned to Master (board 0) or Slave (board 1)*

## Quick Start

### Download Installer (Recommended)

1. Go to **[Releases](https://github.com/agalitsas/RebellDeck-Firmware-Configurator/releases)**
2. Download `RebellDeck-Configurator-Setup-2.0.0-beta.18.exe` (~105 MB) or `.msi` (~114 MB)
3. Run installer — **no Python, no PlatformIO, no Node.js required**
4. Launch **RebellDeck Configurator** from Start Menu

### Developer Setup

```bash
git clone https://github.com/agalitsas/RebellDeck-Firmware-Configurator.git
cd RebellDeck-Firmware-Configurator

# Install Node deps (for development only)
cd configurator && npm install

# Run in dev mode
npm run dev
```

No second checkout is needed. The firmware sources this repo builds are a
committed snapshot in `firmware/` (~240 KB), so the configurator and the firmware
repository are separate projects: this one builds, tests and ships the firmware it
needs, and `https://github.com/agalitsas/RebellDeck-v2-Firmware` stays the place
where hardware work happens.

```bash
node scripts/sync-firmware.mjs          # refresh firmware/ from a checkout
node tests/firmware-vendor.test.cjs     # snapshot complete, and in step with it
```

`sync-firmware.mjs` copies `src/`, `include/`, `tests/`, `scripts/`, `docs/`,
`platformio.ini` and `capabilities.json`, records the upstream commit in
`firmware/UPSTREAM.json`, and deliberately leaves out the generated
per-architecture headers — those belong to a config, not to the repo.

`firmware/` may also carry declared local work: `UPSTREAM.json` lists it under
`patches.files`, and the vendor test fails on any difference that is not declared
there. Today that is the nine behavioural feature flags, which live here rather
than upstream. The sync refuses to run while patches are declared, because it
would overwrite them; re-apply from git history and pass `--force` if you really
mean to drop them.

### Contract and CI helpers

```bash
python scripts/check_contract.py                      # examples vs the vendored contract
python scripts/check_contract.py --compile --firmware firmware
python scripts/sync_firmware_contract.py --firmware <firmware dir>
```

`check_contract.py` is what CI runs, and it compiles against `firmware/` by
default. `sync_firmware_contract.py` refreshes `contract/firmware-symbols.txt`
and `contract/capabilities.json` — run it after syncing the snapshot and commit
the result.

### CLI Generator (Headless)

```bash
# Uses bundled Python in installer, or system Python
python generator/cli.py --config examples/dual_pico2.json --out build/

# Validate only, no output
python generator/cli.py --config examples/dual_pico2.json --validate-only

# Read the config from stdin (this is what the app does)
cat examples/dual_pico2.json | python generator/cli.py --config - --out build/
```

**Bundled runtime paths (after install):**
- Python: `%LOCALAPPDATA%\RebellDeck Configurator\resources\runtime\python\python.exe`
- PlatformIO: `%LOCALAPPDATA%\RebellDeck Configurator\resources\runtime\python\Scripts\pio.exe`

## Wizard Walkthrough

The wizard has 11 steps; which ones appear depends on the architecture you pick.

### Step 1: Architecture
Pick one of four layouts — `single_pico`, `dual_pico`, `single_pico2`, `dual_pico2`.
This step also carries the **global pull-up resistor settings** (enabled, 3V3 or 5V).

### Steps 2-3: Components per board
Enable the components you actually have, on the master and (for dual architectures) the slave.
Selecting components adds the matching configuration steps.

### Steps 4-7: Master board details
Display (controller, resolution, rotation in degrees, SPI pins), rotary encoder,
faders (count, ADC bits, calibration, RC noise-filter capacitor + series resistor),
discrete LEDs. Every GPIO is chosen from a dropdown or the pin grid — no typing.

### Steps 8-9: Slave board details
Keypad matrix (rows, columns, row/column pins, diodes) and extra buttons.

### Step 10: Advanced
I²C bus, USB MIDI identity, feature flags and the OBS MIDI-MG profile.

### Step 11: Build & Flash
- **Generate Headers** — pipes the live wizard state into `generator/cli.py` and writes the C++ headers to `%APPDATA%`
- **Firmware Project** — pick your RebellDeck firmware checkout (the folder with `platformio.ini`); the generated
  headers are copied into its `include/` folder
- **Build & Flash** — PlatformIO compiles `master` (and `slave` on dual architectures) and uploads over USB
- **Read deck** — asks the connected board what it is running and compares it with the configuration on
  screen: firmware version, contract, config revision and the nine behavioural features. The deck announces
  itself every two seconds as well, so the read succeeds even if the board cannot hear the app. A green line
  means the board was built from exactly this configuration; amber shows both revisions and asks you to
  reflash. Nothing needs Python: the expected revision is computed in the app and pinned to the generator by
  a test.

Put the boards in BOOTSEL mode before flashing.

### Step 12: Live View
Opens the deck and shows what the **deck** sees — not what the app sent. Strip buttons,
the 4×4 keypad, all six faders, the encoder's detents, the white LEDs as the board is
driving them, plus slave link, self-test, menu and OBS state. Ten reports a second while
the panel is open, and the deck stops on its own 1.5 s after the panel closes, so a
crashed app cannot leave the board talking.

This is the panel that separates "the key was never read" from "the key was read and its
note never left the board" — the difference that no host-side view can show. It needs
firmware built against **contract 2**: a contract-1 deck answers nothing, and the panel
says so instead of showing zeros.

## Configuration Schema

The configurator reads and writes `schema/rebelldeck.schema.json`. Controls are grouped per
board under `master` and `slave`; `slave` is only present for dual architectures.

```json
{
  "metadata": { "name": "my_deck", "version": "1.1.0", "description": "...", "author": "Me" },
  "architecture": "dual_pico2",
  "master": {
    "display": { "enabled": true, "controller": "ST7789V3", "width": 240, "height": 280,
                 "rotation": 0, "spi": { "frequency_mhz": 24 },
                 "pins": { "cs": 13, "dc": 14, "rst": 15, "sck": 18, "mosi": 19, "blk": 12 } },
    "encoder": { "enabled": true, "pin_a": 2, "pin_b": 3, "pin_btn": 4,
                 "pulses_per_revolution": 24, "quadrature_states_per_detent": 4,
                 "pullup_external": true, "voltage_supply": "3V3" },
    "faders": { "enabled": true, "count": 4, "pins": [26, 27, 28, 29], "adc_bits": 12,
                "calibration": { "min_raw": 64, "max_raw": 4030 },
                "noise_filter": { "enabled": true, "capacitor_uf": 0.1, "resistor_kohm": 10 } },
    "leds":   { "enabled": true, "count": 8, "pins": [6, 7, 8, 9, 10, 11, 12, 13] },
    "ws2812": { "enabled": false, "pin": 16, "pixel_count": 17, "voltage": "5V",
                "brightness_limit": 64, "led_zero_sacrificial": true, "pixel_order": "GRB" },
    "keypad":  { "enabled": false, "rows": 4, "cols": 4, "row_pins": [], "col_pins": [], "diodes": true },
    "buttons": { "enabled": false, "count": 0, "pins": [] }
  },
  "slave": { "...": "same seven blocks" },
  "i2c": { "address": 8, "frequency_khz": 400, "sda_gpio": 0, "scl_gpio": 1 },
  "midi": { "usb_product_name": "RebellDeck", "vendor_id": 4609, "product_id": 19780, "channel_base": 0 },
  "features": { "midi_output": true, "obs_integration": true, "...": "..." },
  "pullup_global": { "enabled": true, "voltage": "3V3" },
  "obs_midi_mg": { "enabled": true, "profile_name": "RebellDeck Profile", "scene_collection": "Main" }
}
```

GPIO assignments are checked per board as you edit: two components on the same
Pico pin, or a component sitting on the reserved I2C pins, raise a banner naming the
board, the pin and both users, and generation stays blocked until you free one. The
tool never reassigns a pin for you — the defaults and every example mirror the
physical board, so a fresh configuration starts conflict-free.

The fader RC values are a hardware record: the firmware's filtering is a moving
average, so the capacitor and resistor document what is fitted rather than changing
the build. The Advanced step marks controls the selected firmware does not read,
using its `capabilities.json`.

Feature flags cover only what the firmware implements. Layers, macros, SysEx, NRPN,
Bluetooth MIDI, Wi-Fi and fader motorisation were removed from the schema in v1.2.0 —
the firmware has no code for them, so a toggle would have been a lie. The firmware's
`capabilities.json` lists them under `not_implemented`, and the app reads that file to
grey out anything the selected build does not honour.

Nine behavioural flags are real switches, marked **wired** in the Advanced step: boot
animation, display menu, EEPROM persistence, encoder navigation, idle screensaver, LED
feedback, MIDI input, MIDI output and OBS integration. The firmware gates each subsystem
on the generated constant with `if constexpr`, so turning one off compiles that behaviour
out. The remaining ten flags repeat a component step (`master_faders`, `slave_keypad`, …)
and stay disabled with a note saying the component step already decides what is fitted.
Turning a wired flag off needs the headers regenerated and a flash to take effect.

### Key Map

Every keypad key carries its own MIDI note and its own WS2812 pixel. The grid is
drawn the way the board is wired — key 1 top-left, row-major — and the strip under
it is the LED chain in wiring order, so a wrong pixel is visible here instead of
on the bench.

- Notes default to 36-51 and follow `base_note + index` until you set one
  explicitly, so an older config keeps working.
- The pixel map defaults to the serpentine order the PCB traces have: 1-4 across,
  then 8-5 back, and so on. Row-major and "No LEDs" are one click away.
- Pixel 0 is the sacrificial booster. It is drawn as `SAC`, is never assignable,
  and the generator will not emit it.
- Two keys on one pixel is an error, a pixel past the fitted strip is an error, and
  a note used twice is a warning — sacrificing a note is legal, silently
  mis-lighting a key is not.
- Changing either map changes the config revision, so a reflash re-seeds the maps
  into the presets rather than leaving the old ones in EEPROM.

**Rotation** is stored as `0` / `1` / `2` / `3` (= 0° / 90° / 180° / 270°) so the generated
headers stay firmware-compatible; the UI shows degrees.

## Example Configurations

Located in `examples/`:

| File | Architecture | Description |
|------|--------------|-------------|
| `dual_pico2.json` | `dual_pico2` | Full dual RP2350 with display, encoder, 4 faders, 8 LEDs, 4×4 keypad, 8 buttons, WS2812 |
| `dual_pico.json` | `dual_pico` | Same as above for RP2040 |
| `single_pico2.json` | `single_pico2` | Single RP2350 with all master controls |
| `single_pico.json` | `single_pico` | Single RP2040 with all master controls |

Every example validates against the schema and compiles against the firmware
(`pio run -e master` and `-e slave`).

## Building from Source

```bash
cd configurator
npm install
npm run build           # Build renderer + main + preload
npm run build:installer # Create NSIS + MSI installers
```

Outputs:
- `dist-installer/RebellDeck-Configurator-Setup-2.0.0-beta.18.exe` (NSIS, ~105 MB)
- `dist-installer/RebellDeck-Configurator-Setup-2.0.0-beta.18.msi` (MSI, ~114 MB)

## Project Structure

```
RebellDeck-Firmware-Configurator/
├── configurator/                 # Electron + React app
│   ├── src/
│   │   ├── main/index.ts        # Electron main process + IPC (spawn, files, dialogs)
│   │   ├── preload/index.ts     # contextBridge API
│   │   └── renderer/src/
│   │       ├── App.tsx          # Main wizard application
│   │       ├── components/      # UI components (shadcn-style) + pin grid / preview
│   │       └── lib/utils.ts     # cn() helper
│   ├── build-resources/
│   │   ├── runtime/python/      # Bundled Python 3.12 + PlatformIO
│   │   └── installer.nsh        # NSIS customizations
│   ├── tests/                   # Node integration tests (spawn/stdin path)
│   └── package.json             # electron-builder config lives here
├── generator/
│   └── cli.py                   # Config -> C++ header generator
├── schema/
│   └── rebelldeck.schema.json   # Canonical configuration schema
├── examples/                     # Example JSON configs
└── README.md
```

## Flashing Instructions

1. **Generate headers** in the configurator (Step 11)
2. **Put boards in BOOTSEL mode**: Hold BOOTSEL button while plugging USB
3. **Click "Build & Flash Both Boards"**
4. Wait for PlatformIO to compile and upload to both boards

> **Note**: The installer includes portable PlatformIO. First build downloads toolchains (~200 MB) — subsequent builds are fast.

## Requirements

| Component | Bundled | Version |
|-----------|---------|---------|
| Python | ✅ | 3.12.8 |
| PlatformIO | ✅ | 6.2.0 |
| Electron | ✅ | 33.4.11 |
| Node.js | Dev only | 20+ |

**Target hardware:**
- Raspberry Pi Pico (RP2040) or Pico 2 (RP2350) × 1 or 2
- ST7789 240×280/320 display, rotary encoder, slide potentiometers, WS2812 LEDs, mechanical keypad

## License

Private repository — Copyright (c) 2026 Agalitsas / Rebell. All rights reserved.

## Links

- **Repository**: https://github.com/agalitsas/RebellDeck-Firmware-Configurator
- **Issues**: https://github.com/agalitsas/RebellDeck-Firmware-Configurator/issues
- **Firmware Repo**: https://github.com/agalitsas/RebellDeck-v2-Firmware-beta
- **OBS MIDI-MG Plugin**: https://github.com/agalitsas/obs-midi-mg
