# Garden of Design - Obsidian Plugin

A 3D garden visualization for your Obsidian vault. Each note becomes a procedurally generated tree, grouped by folder. Browse notes by clicking trees, discover connections through wiki-links and shared tags.

![Garden of Design](https://img.shields.io/badge/Obsidian-Plugin-7C3AED?style=flat&logo=obsidian)

## Features

- **3D Garden View** — Your notes visualized as glowing procedural trees in a Three.js scene with bloom post-processing and floating particles
- **Folder Clustering** — Notes are grouped by folder, each cluster has a unique color
- **Click to Read** — Click any tree to open a preview panel with the full rendered markdown. Click "Open in Editor" to edit
- **Hover Connections** — Hover a tree to see all its wiki-link connections (outgoing and incoming) as glowing arcs. Shared tags show as faint connections
- **Sidebar Navigation** — Search notes, browse by folder/course, or filter by tag
- **Camera Controls** — Orbit, zoom, pan. Auto-rotates gently. Camera animates to clicked trees
- **Dimming** — When hovering or filtering, unrelated trees dim so you can focus

## Installation

### Manual Installation

1. Download `main.js`, `manifest.json`, and `styles.css` from the [latest release](https://github.com/ApratimPanwar/obsidian-garden-of-design/releases)
2. Create a folder `obsidian-garden-of-design` in your vault's `.obsidian/plugins/` directory
3. Copy the three files into that folder
4. Enable the plugin in Obsidian Settings > Community Plugins

### From Source

```bash
git clone https://github.com/ApratimPanwar/obsidian-garden-of-design.git
cd obsidian-garden-of-design
npm install
npm run build
```

Copy `main.js`, `manifest.json`, and `styles.css` to your vault's `.obsidian/plugins/obsidian-garden-of-design/` folder.

## Usage

1. Click the flower icon in the left ribbon, or use the command palette: **Garden of Design: Open Garden View**
2. The garden generates from all markdown files in your vault
3. **Hover** a tree to see its title, preview, tags, and connections
4. **Click** a tree to read the full note in a side panel
5. Use the **sidebar** to search, filter by folder, or filter by tag
6. **Orbit** the garden by dragging, **zoom** with scroll

## How It Works

- Each markdown file = one tree
- Tree **color** = folder it's in (each folder gets a unique color)
- Tree **height/branches** = procedurally generated (seeded by position)
- **Arcs between trees** = wiki-links (`[[Note Name]]`)
- **Faint arcs** = shared tags
- **Clusters** = notes in the same folder are planted near each other

## Tech Stack

- [Three.js](https://threejs.org/) — 3D rendering with WebGL
- [Obsidian API](https://docs.obsidian.md/) — Vault access, metadata cache, markdown rendering
- TypeScript + esbuild

## Author

**Apratim Panwar**
MDes, Department of Design, IISc Bangalore (2025-2026)

## License

MIT
