# Garden of Design

> An interactive 3D visualization for your Obsidian vault — every note becomes a glowing tree, every wiki-link becomes a glowing arc.

![Obsidian](https://img.shields.io/badge/Obsidian-Plugin-7C3AED?style=flat&logo=obsidian&logoColor=white)
![Version](https://img.shields.io/github/v/release/ApratimPanwar/obsidian-garden-of-design?color=4ECDC4)
![Desktop Only](https://img.shields.io/badge/desktop-only-FF6B6B?style=flat)
![License](https://img.shields.io/github/license/ApratimPanwar/obsidian-garden-of-design)

---

## What it does

Garden of Design renders your entire vault as a living 3D garden. Notes are procedurally generated trees clustered by folder. Hover any tree to see its wiki-link connections light up as bezier arcs. Click to read the note. Follow any link directly inside the 3D scene without leaving the view.

Built with Three.js, bloom post-processing, and the Obsidian metadata cache.

---

## Features

### Navigation
- **Orbit / zoom / pan** — drag to orbit, scroll to zoom, right-click to pan
- **Auto-rotate** — the garden slowly rotates; stops when you interact
- **Camera fly-to** — clicking a note or search result animates the camera smoothly to that tree
- **Fullscreen** — `Ctrl+F` or the `⛶` button in the top-right corner

### Notes as Trees
- Each markdown file renders as a unique procedural tree (trunk, recursive branches, leaf spheres)
- **Folder = cluster** — notes in the same folder are planted near each other, each cluster gets its own color
- **Glowing top node** — a bright orb sits at the trunk apex; this is the primary clickable target for each note
- **Floating title label** — the note name floats above every tree so you can read it at a glance
- Tree shape is seeded by position — the same note always looks the same

### Connections
- **Hover any tree** → outgoing wiki-links appear as bright glowing arcs, incoming links as dimmer arcs, shared tags as faint grey arcs
- **Hover any arc** → a bottom panel appears showing `From Note → To Note` with both as clickable buttons
- **Click an arc's button** → camera flies to that note and opens its preview
- Unconnected trees dim to 8% opacity so you can focus on the current note's network

### Note Preview Panel
- Click any tree → right-side panel opens with the full rendered markdown
- **Outgoing link chips** — every `[[wikilink]]` in the note shows as a colour-coded clickable chip; click one to fly to that note
- **Internal links** in the rendered body are also clickable and navigate the 3D garden
- **Open in Editor** button to jump to the standard Obsidian editor

### Search
- **Sidebar filter** — type to hide/show trees in real time by title, folder, tag, or content
- **`Ctrl+K` quick search** — full-screen overlay with live results showing title, description, and folder; Enter or click to fly to the note; Escape to close
- **Folder list** — click any folder in the sidebar to fly the camera to that cluster
- **Tag list** — click any tag to highlight all notes sharing it

### Frontmatter integration
Add a `description` field to any note's frontmatter and it will appear in the hover tooltip and search results:

```yaml
---
description: "One-line summary shown on hover and in search"
tags: [concept, method]
---
```

---

## Installation

### Community Plugin (recommended)
Search for **Garden of Design** in Obsidian → Settings → Community Plugins → Browse.

### Manual
1. Download `main.js`, `manifest.json`, `styles.css` from the [latest release](https://github.com/ApratimPanwar/obsidian-garden-of-design/releases/latest)
2. Create `.obsidian/plugins/garden-of-design/` in your vault
3. Copy the three files into that folder
4. Enable the plugin in Settings → Community Plugins

### Build from source
```bash
git clone https://github.com/ApratimPanwar/obsidian-garden-of-design.git
cd obsidian-garden-of-design
npm install
npm run build
```
Copy `main.js`, `manifest.json`, `styles.css` to `.obsidian/plugins/garden-of-design/`.

---

## Usage

1. Click the 🌸 **flower icon** in the left ribbon, or open the command palette (`Ctrl+P`) and run **Open Garden View**
2. The garden loads all markdown files in your vault — larger vaults take a few seconds
3. Hover trees to see connections, click to read, follow arcs and link chips to traverse your knowledge graph

### Keyboard shortcuts

| Shortcut | Action |
|----------|--------|
| `Ctrl+K` | Open quick search overlay |
| `Ctrl+F` | Toggle fullscreen |
| `Esc` | Close search overlay / close note preview |

---

## How the garden is laid out

| Element | Meaning |
|---------|---------|
| **Tree color** | Folder the note lives in |
| **Cluster position** | All notes in the same folder are near each other |
| **Top node (glowing orb)** | The note itself — primary click target |
| **Bright arc** | Outgoing wiki-link from the hovered note |
| **Dim arc** | Incoming wiki-link pointing to the hovered note |
| **Grey arc** | Shared tags (no direct link) |
| **Folder label** | Ground-level text label at each cluster center |

---

## Tech stack

- [Three.js](https://threejs.org/) — WebGL 3D rendering
- UnrealBloomPass — glow / bloom post-processing
- OrbitControls — camera navigation
- Obsidian API — vault reading, metadata cache, MarkdownRenderer
- TypeScript + esbuild

---

## Requirements

- Obsidian 1.0.0 or later
- Desktop only (uses WebGL via Three.js — not available on mobile)

---

## Author

**Apratim Panwar**  
MDes, Department of Design, IISc Bangalore  
[github.com/ApratimPanwar](https://github.com/ApratimPanwar)

---

## License

[MIT](LICENSE)
