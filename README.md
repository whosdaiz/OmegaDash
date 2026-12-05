# OmegaDash

A native Constelia dashboard for Omega: scripts, session logs, and loot.

Works on **Windows** and **Linux**. Launch Omega / process watch is Windows-only; scripts, logs, profile, loot, and settings work on both.

## Requirements

- Python **3.10+**
- pip packages from `requirements.txt` (`pywebview`)
- First-run internet for fonts (CDN in `index.html`)

### Windows

WebView2 is used when the Edge runtime is present (normal on current Windows).

```powershell
cd OmegaDash
python -m pip install -r requirements.txt
python app.py
```

### Linux

pywebview needs GTK 3 + WebKitGTK. Tk is used for the folder picker. On Debian / Ubuntu / Mint:

```bash
sudo apt install python3-gi python3-gi-cairo gir1.2-gtk-3.0 gir1.2-webkit2-4.1 python3-tk
cd OmegaDash
python3 -m pip install -r requirements.txt
python3 app.py
```

Fedora:

```bash
sudo dnf install python3-gobject gtk3 webkit2gtk4.1 python3-tkinter
```

If WebKit 4.1 is not in your repos, try `gir1.2-webkit2-4.0` / `webkit2gtk3` instead.

## Run

### Quick launch (Windows)

Double-click **`launch.vbs`** to start the app with no console window. It uses `pythonw.exe` so only the dashboard window appears, and automatically `cd`s to the project folder and prefers a `venv\` Python when one exists.

Paste your Constelia API key in **Settings**. The dashboard then loads your member profile, installed scripts, cloud catalog, loot status, and the Omega `last_session` log.

## Toggle key and always on top

**Windows only.** The dashboard is pinned above other windows and **Insert** shows or hides it from anywhere, including from inside a fullscreen game. Both live in **Settings > Desktop**.

Showing the window also hands the mouse back: a fullscreen game normally clips the cursor to its own window, which would leave the dashboard unclickable, so the cursor clip is cleared while the window holds focus and the game gets it back as soon as you hide the window or alt-tab. Hiding returns focus to whatever had it before.

The key is read with `GetAsyncKeyState` on a background thread, which is why it works while a game owns the keyboard — and also why it fires while you are typing in the dashboard. Rebind it to something you do not type if that gets in the way; while **Settings** is waiting for a key, the native toggle is held off so you can rebind to the key it is already on.

Press a key or a mouse button to bind it, **Escape** to keep the current one. Single letters and digits, `f1`–`f24`, `insert`, `home`, `end`, `delete`, `pageup`, `pagedown`, the arrow keys, `space`, `tab`, `enter`, `backspace`, `capslock`, `scrolllock`, `pause`, the modifiers (`shift`, `lshift`, `ctrl`, `alt`, `lwin`, …) and `mouse1`–`mouse5` all work.

Turning **Always on top** off unpins the window; the toggle key keeps working either way.

## CS2 inventory and CS2 stats

Two optional tabs, ported from the Argus dashboard.

**Inventory** reads your CS2 inventory straight from Steam through a hidden browser window that holds the Steam sign-in, so newly unboxed and trade-protected items show up exactly as they do on Steam. Sign in once from the tab (or **Settings > Accounts & API keys**) and it is remembered on this PC. Item prices are the lowest CSFloat buy-now listing for that item and wear, and need a free CSFloat API key.

**CS2 stats** shows Premier and FACEIT ranks, Leetify ratings, aim and utility stats, per-map ranks, and recent matches with full scoreboards. It uses the Steam account signed in for the inventory tab. A Leetify API key is optional — without one Leetify applies stricter rate limits. Per Leetify's developer guidelines nothing from their API is written to disk; responses are cached in memory only.

Both keys live behind **Manage API keys** in **Settings > Accounts & API keys**, next to the Constelia key, in `inventory/keys.json` — encrypted with Windows DPAPI and tied to your Windows account on this PC. The dialog shows all three keys the same way; only the file behind them differs (the Constelia key stays in `omega-secrets.json`).

Everything these tabs store lives in `inventory/` next to the app (`items.json`, `pricelist.json`, `prices.json`, `iconbox.json`, `keys.json`, `state.json`), kept apart from the dashboard's own files. The Steam sign-in cookies live in `webview-data/`. Delete either folder to start over.

Sign-in is Windows-only: it needs WebView2 and DPAPI.

## Script UI schema

Installed scripts can declare an `omegadash` table (`OmegaDash` also matches). Dash reads it from the script source and uses it only to pick widgets for keys that already exist in `configuration.omega`. The full Lua is never sent to the UI. Bare words and quoted specs both parse; specs with `|` must be quoted.

```lua
local OmegaDash = {
  name = input,
  esp_color = color,
  tabs = {
    Aim = {
      enabled = toggle,
      aim_strength = "slider|1,10,1",
      fov = "range|1,10,1",
      response = curves,
      aim_curve = "curves|ease in, ease out",
      ExpandSection = {
        keys = {
          activation_key = keybind,
          aim_key = keybindm,
        },
      },
    },
    Bones = {
      bone = boneselect,
      bones = bone_multi,
      ExpandSection = {
        extra = {
          debug = boneselect,
        },
      },
    },
    Misc = {
      hitbox = "dropdown|Head,Neck,Chest",
      hitboxes = "multidropdown|Head,Neck,Chest",
      jump_delay_ms = "slider|1,40,0.5",
    },
  },
}
```

| Spec | Widget | Stored value |
| --- | --- | --- |
| `toggle` | checkbox | `true` / `false` |
| `slider\|min,max,step` | themed slider + readout | int if min, max, and step are all whole numbers; float if any has a decimal |
| `range\|min,max,step` | two-handle slider | `{start, end}` |
| `input` | text | string |
| `dropdown\|A,B,C` | select | chosen string |
| `multidropdown\|A,B,C` | multi-select | `{"Head", "Neck"}` |
| `color` | color picker | hex color string; works on any key, not only names with `color` |
| `keybind` | capture next key | `keys.lua` name, e.g. `MOUSE_LEFT`, `MOUSE_XBUTTON2`, `F`, `SPACE` |
| `keybindm` | key popup + toggle/hold | `{"MOUSE_LEFT", "toggle"}` or `{"F", "hold"}` |
| `curves` | curve picker (all) | `ease_in`, `ease_out`, `exponential`, `ease_out_expo`, `sigmoid`, `linear`, `ease_in_out`, `ease_in_cubic`, or `ease_out_cubic` |
| `curves\|ease in, ease out` | curve picker (listed only) | same IDs; display names or ids both match |
| `boneselect` | bone studio (single) | `7` |
| `bone_multi` | bone studio (toggle) | `{4, 6, 7}` |

Slider current value comes from config. There is no default in the spec and no separate `sliderf`.

**Keybinds** write the names from Omega `scripts/lib/keys.lua`. While the control says **Press a key…**, click the bind button (or anywhere inside the `keybindm` popup) to set `MOUSE_LEFT`. Escape, or clicking outside `keybindm` while it still says Press a key, cancels and keeps the previous bind. After a key is set, clicking outside `keybindm` closes and keeps the new value. `keybindm` adds a toggle/hold mode. Scripts can pass the name to `keys.is_down` or `keys.get_key`:

```lua
keys.is_down(config.key)
```

**Color** — keys whose names contain `color` or `colour` still get the picker automatically. `color` in this table forces the picker on any other key (for example `check_distance = color`).

**Curves** — `curves` shows every built-in easing. `"curves|ease in, ease out"` shows only the named ones. Names and ids both work (`ease in`, `Ease in`, `ease_in`). Unknown stored ids fall back to `ease_in`.

**Tabs** — wrap groups in `tabs = { Aim = { ... }, Bones = { ... } }`. Titles are pill buttons along the top, centered, and scroll sideways if they overflow. `ExpandSection` can live inside a tab. Fields stay flat in `configuration.omega`. Specs outside `tabs` stay visible on every tab. Switching tabs does not wipe the other tab’s values.

**Sections** — wrap groups in `ExpandSection = { name = { ... } }`. Each inner key is an expander title (`optionA` → “Option A”). Collapsed by default; open state is remembered until the editor closes. Fields inside stay flat in `configuration.omega`.

**Bones** — `boneselect` and `bone_multi` always use the bone studio, even if the stored value is a bool or something else. Each `ExpandSection` with bone fields gets its own **Bone editor** at the top of that section; it only edits bones in that group. Unsectioned bones on a tab still use a button under Show hidden. **Back**, or clicking beside the panel, returns to the field list and does not close the script. The header X is hidden in this studio so it is not confused with Back. Click a row to choose which field you are editing. Single-select replaces the bone; multi toggles ids. `custom_bones` (cloud #295) keeps its own editor, still shows the X, and does not use this table.

No spec: Dash infers the field the same way as before. A schema key with no settings key is skipped. If a spec is present, that widget is used regardless of the stored type. Fields with a spec appear in the same order as the `omegadash` table; other settings keys follow after.

## API key

The Constelia key lives behind **Manage API keys** in **Settings > Accounts & API keys**, alongside the CSFloat and Leetify keys. Each row shows whether the key is set, reveals or copies the saved value, and updates or deletes it. A Constelia key shorter than 560 characters is rejected as truncated, since a partial key fails every request with a confusing error.

It is stored in `omega-secrets.json` next to the app:

- **Windows** — DPAPI (tied to your Windows user)
- **Linux / macOS** — encrypted for this user on this machine (`uid` + `/etc/machine-id`), file mode `600`

A Windows secrets file will not decrypt on Linux (and the other way around). Paste the key again on the new OS.

Loot roll history is stored in `omegadash.sqlite`.

## Linux notes

- **Launch Omega** and the rootlink stall restart use Windows process APIs. They do nothing on Linux; start Omega yourself.
- The toggle key, always on top and the cursor release are Windows-only. The window still opens; the key simply does nothing.
- **CS2 inventory** and **CS2 stats** need DPAPI for the API keys, so they are Windows-only too.
- Frameless chrome (DWM caption, native resize hits) is Windows-specific. The GTK window still opens.
- Copying `omega-secrets.json` between machines or users will not unlock the key.

## Build an executable

`icons/omegadash.ico` is embedded in the `.exe` (Explorer, taskbar, Alt-Tab). On Linux, `webview.start(icon=...)` also uses that file.

The spec is **one-file**: you get a single `OmegaDash.exe`. The first launch unpacks to a temp directory, so it is a bit slower to start. SQLite, settings, and the API key are written **next to the exe**, not into temp.

From `OmegaDash/`:

```powershell
python -m pip install pyinstaller
pyinstaller --noconfirm OmegaDash.spec
```

Linux:

```bash
python3 -m pip install pyinstaller
pyinstaller --noconfirm OmegaDash.spec
```

The build is `dist/OmegaDash.exe`. Use `OmegaDash.spec` so the icon is written into the exe. A one-off `--icon` on the command line is easy to miss if an old spec is reused.
