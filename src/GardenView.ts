import { ItemView, WorkspaceLeaf, TFile, Plugin, MarkdownRenderer } from "obsidian";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";

export const VIEW_TYPE_GARDEN = "garden-of-design-view";

// ── Types ──
interface NoteNode {
  file: TFile;
  title: string;
  folder: string;
  tags: string[];
  outLinks: string[];
  content: string;
  description: string;
  group: THREE.Group;
  treeData: { maxScale: number; height: number };
  position: THREE.Vector3;
  color: THREE.Color;
  topNode: THREE.Mesh | null;
}

interface ConnectionRef {
  line: THREE.Line;
  hitMesh: THREE.Mesh;
  from: NoteNode;
  to: NoteNode;
  type: "outgoing" | "incoming" | "tag";
}

// ── Color palette ──
const FOLDER_COLORS: Record<string, string> = {};
const PALETTE = [
  "#FF6B6B", "#4ECDC4", "#45B7D1", "#96CEB4", "#FFEAA7",
  "#DDA0DD", "#98D8C8", "#F7DC6F", "#BB8FCE", "#85C1E9",
  "#F0B27A", "#82E0AA", "#F1948A", "#AED6F1", "#D7BDE2",
];

function getFolderColor(folder: string): string {
  if (!FOLDER_COLORS[folder]) {
    const idx = Object.keys(FOLDER_COLORS).length % PALETTE.length;
    FOLDER_COLORS[folder] = PALETTE[idx];
  }
  return FOLDER_COLORS[folder];
}

function seededRandom(seed: number) {
  let s = seed;
  return () => {
    s = (s * 16807 + 0) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

export class GardenView extends ItemView {
  private plugin: Plugin;
  private container!: HTMLElement;
  private renderer!: THREE.WebGLRenderer;
  private scene!: THREE.Scene;
  private camera!: THREE.PerspectiveCamera;
  private controls!: OrbitControls;
  private composer!: EffectComposer;
  private clock = new THREE.Clock();
  private notes: NoteNode[] = [];
  private noteMap = new Map<string, NoteNode>();
  private raycaster = new THREE.Raycaster();
  private mouse = new THREE.Vector2(-999, -999);
  private hoveredNote: NoteNode | null = null;
  private hoveredConnection: ConnectionRef | null = null;
  private connectionGroup = new THREE.Group();
  private activeConnections: ConnectionRef[] = [];
  private particles!: THREE.Points;
  private particleSpeeds: number[] = [];
  private animFrameId = 0;

  // UI elements
  private infoPanel!: HTMLElement;
  private notePreview!: HTMLElement;
  private sidebar!: HTMLElement;
  private folderList!: HTMLElement;
  private tagList!: HTMLElement;
  private sidebarSearch!: HTMLInputElement;
  private searchOverlay!: HTMLElement;
  private searchResultsEl!: HTMLElement;
  private linkHoverPanel!: HTMLElement;

  constructor(leaf: WorkspaceLeaf, plugin: Plugin) {
    super(leaf);
    this.plugin = plugin;
  }

  getViewType() { return VIEW_TYPE_GARDEN; }
  getDisplayText() { return "Garden of Design"; }
  getIcon() { return "flower"; }

  async onOpen() {
    const root = this.containerEl.children[1] as HTMLElement;
    root.empty();
    root.addClass("garden-root");

    this.sidebar = root.createDiv("garden-sidebar");
    const main = root.createDiv("garden-main");
    this.container = main.createDiv("garden-canvas-wrap");

    this.buildSidebar();

    // Hover info panel (top-center)
    this.infoPanel = main.createDiv("garden-info-panel");
    this.infoPanel.style.display = "none";

    // Link hover panel (bottom-center)
    this.linkHoverPanel = main.createDiv("garden-link-hover");
    this.linkHoverPanel.style.display = "none";

    // Note preview panel (right side)
    this.notePreview = main.createDiv("garden-note-preview");
    this.notePreview.style.display = "none";
    const closeBtn = this.notePreview.createDiv("garden-preview-close");
    closeBtn.textContent = "✕";
    closeBtn.addEventListener("click", () => { this.notePreview.style.display = "none"; });
    this.notePreview.createDiv("garden-preview-content");

    // Fullscreen button
    const fsBtn = main.createDiv("garden-fullscreen-btn");
    fsBtn.innerHTML = "⛶";
    fsBtn.title = "Toggle fullscreen (Ctrl+F)";
    fsBtn.addEventListener("click", () => this.toggleFullscreen());

    // Quick search overlay
    this.buildSearchOverlay(main);

    this.initThree();
    await this.parseVault();
    this.buildNoteMap();
    this.buildGarden();
    this.buildParticles();
    this.populateSidebar();

    this.container.addEventListener("mousemove", this.onMouseMove.bind(this));
    this.container.addEventListener("click", this.onClick.bind(this));
    window.addEventListener("resize", this.handleResize.bind(this));
    window.addEventListener("keydown", this.onKeyDown.bind(this));

    this.animate();
  }

  async onClose() {
    cancelAnimationFrame(this.animFrameId);
    this.renderer?.dispose();
    this.scene?.traverse((obj: any) => {
      if (obj.geometry) obj.geometry.dispose();
      if (obj.material) {
        if (Array.isArray(obj.material)) obj.material.forEach((m: any) => m.dispose());
        else obj.material.dispose();
      }
    });
    window.removeEventListener("resize", this.handleResize.bind(this));
    window.removeEventListener("keydown", this.onKeyDown.bind(this));
  }

  // ═══════════════════════════════════════════════
  //  SIDEBAR
  // ═══════════════════════════════════════════════
  private buildSidebar() {
    const header = this.sidebar.createDiv("garden-sidebar-header");
    header.createEl("h3", { text: "🌿 Garden of Design" });

    const searchWrap = this.sidebar.createDiv("garden-search-wrap");
    this.sidebarSearch = searchWrap.createEl("input", {
      type: "text",
      placeholder: "Filter trees...",
      cls: "garden-search",
    });
    this.sidebarSearch.addEventListener("input", () => this.filterNotes());

    this.sidebar.createEl("h4", { text: "Folders", cls: "garden-sidebar-section" });
    this.folderList = this.sidebar.createDiv("garden-folder-list");

    this.sidebar.createEl("h4", { text: "Tags", cls: "garden-sidebar-section" });
    this.tagList = this.sidebar.createDiv("garden-tag-list");

    this.sidebar.createEl("h4", { text: "Legend", cls: "garden-sidebar-section" });
    const legend = this.sidebar.createDiv("garden-legend");
    legend.createDiv("garden-legend-item").innerHTML =
      '<span style="color:#ff8c42">●</span> Hover tree → see connections';
    legend.createDiv("garden-legend-item").innerHTML =
      '<span style="color:#4ECDC4">——</span> Click arc → follow link';
    legend.createDiv("garden-legend-item").innerHTML =
      '<span style="color:#DDA0DD">●</span> Click node → read note';
    legend.createDiv("garden-legend-item").innerHTML =
      '<kbd>Ctrl+K</kbd> Quick search';
  }

  private buildSearchOverlay(parent: HTMLElement) {
    this.searchOverlay = parent.createDiv("garden-search-overlay");
    this.searchOverlay.style.display = "none";

    const box = this.searchOverlay.createDiv("garden-search-box");
    const input = box.createEl("input", {
      type: "text",
      placeholder: "Search notes — type to find, Enter to open, Esc to close",
      cls: "garden-search-main",
    });
    this.searchResultsEl = box.createDiv("garden-search-results");

    input.addEventListener("input", () => {
      const q = input.value.toLowerCase().trim();
      this.searchResultsEl.empty();
      if (!q) return;

      const matches = this.notes
        .filter(n =>
          n.title.toLowerCase().includes(q) ||
          n.folder.toLowerCase().includes(q) ||
          n.tags.some(t => t.toLowerCase().includes(q)) ||
          n.description.toLowerCase().includes(q) ||
          n.content.toLowerCase().includes(q)
        )
        .slice(0, 14);

      for (const n of matches) {
        const item = this.searchResultsEl.createDiv("garden-search-result-item");
        const dot = item.createEl("span", { cls: "garden-dot" });
        dot.style.background = n.color.getStyle();
        const info = item.createDiv("garden-search-result-info");
        info.createDiv("garden-search-result-title").textContent = n.title;
        if (n.description) {
          info.createDiv("garden-search-result-desc").textContent = n.description;
        }
        const badge = item.createEl("span", { cls: "garden-search-result-folder", text: n.folder });
        badge.style.color = n.color.getStyle();

        item.addEventListener("click", () => {
          this.closeSearchOverlay();
          this.focusNote(n);
        });
      }

      if (matches.length === 0) {
        this.searchResultsEl.createDiv("garden-search-empty").textContent = "No notes found";
      }
    });

    input.addEventListener("keydown", (e) => {
      if (e.key === "Escape") { this.closeSearchOverlay(); return; }
      if (e.key === "Enter") {
        const first = this.searchResultsEl.querySelector(".garden-search-result-item") as HTMLElement;
        if (first) first.click();
      }
      if (e.key === "ArrowDown") {
        const items = this.searchResultsEl.querySelectorAll(".garden-search-result-item");
        if (items.length) (items[0] as HTMLElement).focus();
      }
    });

    // Close on background click
    this.searchOverlay.addEventListener("click", (e) => {
      if (e.target === this.searchOverlay) this.closeSearchOverlay();
    });
  }

  private openSearchOverlay() {
    this.searchOverlay.style.display = "flex";
    const input = this.searchOverlay.querySelector(".garden-search-main") as HTMLInputElement;
    input.value = "";
    this.searchResultsEl.empty();
    setTimeout(() => input.focus(), 50);
  }

  private closeSearchOverlay() {
    this.searchOverlay.style.display = "none";
  }

  private onKeyDown(e: KeyboardEvent) {
    if ((e.ctrlKey || e.metaKey) && e.key === "k") {
      e.preventDefault();
      this.openSearchOverlay();
    }
    if (e.key === "Escape") {
      this.closeSearchOverlay();
      this.notePreview.style.display = "none";
    }
    if ((e.ctrlKey || e.metaKey) && e.key === "f") {
      e.preventDefault();
      this.toggleFullscreen();
    }
  }

  private toggleFullscreen() {
    const el = this.containerEl.parentElement || this.containerEl;
    if (!document.fullscreenElement) {
      el.requestFullscreen?.().catch(() => {});
    } else {
      document.exitFullscreen?.().catch(() => {});
    }
  }

  private populateSidebar() {
    const folders = [...new Set(this.notes.map(n => n.folder))].sort();
    this.folderList.empty();
    for (const f of folders) {
      const color = getFolderColor(f);
      const el = this.folderList.createDiv("garden-folder-item");
      el.innerHTML = `<span class="garden-dot" style="background:${color}"></span>${f || "Root"}`;
      el.addEventListener("click", () => this.focusFolder(f));
      el.addEventListener("mouseenter", () => this.highlightFolder(f));
      el.addEventListener("mouseleave", () => this.unhighlightAll());
    }

    const tagCounts = new Map<string, number>();
    for (const n of this.notes) {
      for (const t of n.tags) tagCounts.set(t, (tagCounts.get(t) || 0) + 1);
    }
    const sortedTags = [...tagCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 30);
    this.tagList.empty();
    for (const [tag, count] of sortedTags) {
      const el = this.tagList.createDiv("garden-tag-item");
      el.textContent = `#${tag} (${count})`;
      el.addEventListener("click", () => this.focusTag(tag));
      el.addEventListener("mouseenter", () => this.highlightTag(tag));
      el.addEventListener("mouseleave", () => this.unhighlightAll());
    }
  }

  // ═══════════════════════════════════════════════
  //  VAULT PARSING
  // ═══════════════════════════════════════════════
  private async parseVault() {
    const files = this.app.vault.getMarkdownFiles();
    this.notes = [];

    for (const file of files) {
      const content = await this.app.vault.cachedRead(file);
      const meta = this.app.metadataCache.getFileCache(file);

      const tags: string[] = [];
      if (meta?.frontmatter?.tags) {
        const ft = meta.frontmatter.tags;
        if (Array.isArray(ft)) tags.push(...ft);
        else if (typeof ft === "string") tags.push(...ft.split(",").map((t: string) => t.trim()));
      }
      if (meta?.tags) {
        for (const t of meta.tags) tags.push(t.tag.replace(/^#/, ""));
      }

      const outLinks: string[] = [];
      if (meta?.links) {
        for (const link of meta.links) {
          outLinks.push(link.link.split("#")[0].split("|")[0]);
        }
      }

      const description: string = meta?.frontmatter?.description || "";
      const parts = file.path.split("/");
      const folder = parts.length > 1 ? parts[parts.length - 2] : "";

      this.notes.push({
        file,
        title: file.basename,
        folder,
        tags,
        outLinks,
        content: content.substring(0, 600),
        description,
        group: new THREE.Group(),
        treeData: { maxScale: 1, height: 4 },
        position: new THREE.Vector3(),
        color: new THREE.Color(getFolderColor(folder)),
        topNode: null,
      });
    }
  }

  private buildNoteMap() {
    this.noteMap.clear();
    for (const n of this.notes) {
      this.noteMap.set(n.file.basename.toLowerCase(), n);
      this.noteMap.set(n.file.path.toLowerCase(), n);
    }
  }

  // ═══════════════════════════════════════════════
  //  THREE.JS SETUP
  // ═══════════════════════════════════════════════
  private initThree() {
    const w = this.container.clientWidth || 800;
    const h = this.container.clientHeight || 600;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x050508);
    this.scene.fog = new THREE.FogExp2(0x050508, 0.008);

    this.camera = new THREE.PerspectiveCamera(60, w / h, 0.1, 500);
    this.camera.position.set(0, 25, 60);

    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setSize(w, h);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.2;
    this.container.appendChild(this.renderer.domElement);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.05;
    this.controls.autoRotate = true;
    this.controls.autoRotateSpeed = 0.2;
    this.controls.maxPolarAngle = Math.PI * 0.85;
    this.controls.minDistance = 5;
    this.controls.maxDistance = 150;
    this.controls.target.set(0, 8, 0);

    const ambient = new THREE.AmbientLight(0x222233, 0.5);
    this.scene.add(ambient);
    const dirLight = new THREE.DirectionalLight(0xffffff, 0.3);
    dirLight.position.set(10, 30, 20);
    this.scene.add(dirLight);

    const groundGeo = new THREE.PlaneGeometry(200, 200);
    const groundMat = new THREE.MeshStandardMaterial({ color: 0x0a0a12, roughness: 1 });
    const ground = new THREE.Mesh(groundGeo, groundMat);
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.5;
    this.scene.add(ground);

    const renderPass = new RenderPass(this.scene, this.camera);
    const bloomPass = new UnrealBloomPass(new THREE.Vector2(w, h), 0.8, 0.4, 0.3);
    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(renderPass);
    this.composer.addPass(bloomPass);

    this.scene.add(this.connectionGroup);
  }

  // ═══════════════════════════════════════════════
  //  GARDEN / TREE GENERATION
  // ═══════════════════════════════════════════════
  private buildGarden() {
    const folderGroups = new Map<string, NoteNode[]>();
    for (const n of this.notes) {
      const arr = folderGroups.get(n.folder) || [];
      arr.push(n);
      folderGroups.set(n.folder, arr);
    }

    const folderKeys = [...folderGroups.keys()];
    const angleStep = (Math.PI * 2) / Math.max(folderKeys.length, 1);
    const clusterRadius = 25;

    folderKeys.forEach((folder, fi) => {
      const group = folderGroups.get(folder)!;
      const baseAngle = fi * angleStep;
      const cx = Math.cos(baseAngle) * clusterRadius;
      const cz = Math.sin(baseAngle) * clusterRadius;
      const rand = seededRandom(fi * 1000 + 42);

      group.forEach((note, ni) => {
        const subAngle = (ni / group.length) * Math.PI * 2;
        const subR = 3 + rand() * 8;
        const x = cx + Math.cos(subAngle) * subR;
        const z = cz + Math.sin(subAngle) * subR;

        note.position.set(x, 0, z);
        note.group.position.copy(note.position);

        const treeHeight = 4 + rand() * 8;
        note.treeData.height = treeHeight;
        const branchCount = 3 + Math.floor(rand() * 4);
        this.createTree(note, treeHeight, branchCount, rand);

        this.scene.add(note.group);
      });

      this.createFolderLabel(folder, cx, cz);
    });
  }

  private createTree(note: NoteNode, height: number, branches: number, rand: () => number) {
    const color = note.color;
    const group = note.group;

    // Trunk
    const trunkGeo = new THREE.CylinderGeometry(0.08, 0.15, height, 6);
    const trunkMat = new THREE.MeshStandardMaterial({
      color: color.clone().multiplyScalar(0.5),
      emissive: color.clone().multiplyScalar(0.15),
      roughness: 0.8,
    });
    const trunk = new THREE.Mesh(trunkGeo, trunkMat);
    trunk.position.y = height / 2;
    trunk.userData.noteId = note.file.path;
    group.add(trunk);

    // TOP NODE — glowing orb at apex, the main clickable "node"
    const topGeo = new THREE.SphereGeometry(0.5, 16, 16);
    const topMat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
    });
    const topNode = new THREE.Mesh(topGeo, topMat);
    topNode.position.y = height + 0.4;
    topNode.userData.noteId = note.file.path;
    topNode.userData.isTopNode = true;
    group.add(topNode);
    note.topNode = topNode;

    // Floating title label above the top node
    this.createNoteLabel(note, height + 1.5);

    // Branches + leaves
    this.createBranch(group, note, new THREE.Vector3(0, height, 0), height * 0.5, branches, 0, rand);
  }

  private createNoteLabel(note: NoteNode, y: number) {
    const title = note.title.length > 22 ? note.title.substring(0, 20) + "…" : note.title;
    const canvas = document.createElement("canvas");
    canvas.width = 512;
    canvas.height = 72;
    const ctx = canvas.getContext("2d")!;
    ctx.clearRect(0, 0, 512, 72);

    // Background pill
    ctx.fillStyle = "rgba(5,5,8,0.7)";
    ctx.beginPath();
    ctx.roundRect(12, 8, 488, 54, 10);
    ctx.fill();

    ctx.fillStyle = note.color.getStyle();
    ctx.font = "bold 24px 'Courier New', monospace";
    ctx.textAlign = "center";
    ctx.globalAlpha = 0.95;
    ctx.fillText(title, 256, 48);

    const tex = new THREE.CanvasTexture(canvas);
    const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, opacity: 0.9, depthWrite: false });
    const sprite = new THREE.Sprite(mat);
    sprite.position.y = y;
    sprite.scale.set(12, 1.7, 1);
    sprite.userData.noteId = note.file.path;
    note.group.add(sprite);
  }

  private createBranch(
    group: THREE.Group, note: NoteNode,
    origin: THREE.Vector3, length: number,
    count: number, depth: number, rand: () => number
  ) {
    if (depth > 3 || length < 0.3) return;
    const color = note.color;

    for (let i = 0; i < count; i++) {
      const angle = rand() * Math.PI * 2;
      const pitch = Math.PI * 0.15 + rand() * Math.PI * 0.35;
      const dir = new THREE.Vector3(
        Math.sin(pitch) * Math.cos(angle),
        Math.cos(pitch),
        Math.sin(pitch) * Math.sin(angle)
      );
      const endPt = origin.clone().add(dir.multiplyScalar(length));

      const linePts = [origin, endPt];
      const geo = new THREE.BufferGeometry().setFromPoints(linePts);
      const mat = new THREE.LineBasicMaterial({
        color: color.clone().multiplyScalar(0.6 + depth * 0.1),
        transparent: true,
        opacity: 0.7 - depth * 0.15,
      });
      const line = new THREE.Line(geo, mat);
      line.userData.noteId = note.file.path;
      group.add(line);

      // Leaf node at branch tip — glowing sphere, also clickable
      if (depth >= 1) {
        const leafGeo = new THREE.SphereGeometry(0.15 + rand() * 0.22, 6, 6);
        const leafMat = new THREE.MeshBasicMaterial({
          color,
          transparent: true,
          opacity: 0.5 + rand() * 0.3,
          blending: THREE.AdditiveBlending,
        });
        const leaf = new THREE.Mesh(leafGeo, leafMat);
        leaf.position.copy(endPt);
        leaf.userData.noteId = note.file.path;
        group.add(leaf);
      }

      this.createBranch(group, note, endPt, length * 0.6, Math.max(1, count - 1), depth + 1, rand);
    }
  }

  private createFolderLabel(folder: string, x: number, z: number) {
    const canvas = document.createElement("canvas");
    canvas.width = 512;
    canvas.height = 64;
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = getFolderColor(folder);
    ctx.font = "bold 28px 'Courier New', monospace";
    ctx.textAlign = "center";
    ctx.globalAlpha = 0.5;
    ctx.fillText((folder || "Root").toUpperCase(), 256, 44);
    const tex = new THREE.CanvasTexture(canvas);
    const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, opacity: 0.6 });
    const sprite = new THREE.Sprite(mat);
    sprite.position.set(x, -0.2, z);
    sprite.scale.set(18, 2.25, 1);
    this.scene.add(sprite);
  }

  // ═══════════════════════════════════════════════
  //  PARTICLES
  // ═══════════════════════════════════════════════
  private buildParticles() {
    const count = 1500;
    const positions = new Float32Array(count * 3);
    this.particleSpeeds = [];
    for (let i = 0; i < count; i++) {
      positions[i * 3] = (Math.random() - 0.5) * 120;
      positions[i * 3 + 1] = Math.random() * 50;
      positions[i * 3 + 2] = (Math.random() - 0.5) * 120;
      this.particleSpeeds.push(0.005 + Math.random() * 0.02);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    const mat = new THREE.PointsMaterial({
      size: 0.12, color: 0xffffff, transparent: true, opacity: 0.3,
      blending: THREE.AdditiveBlending, depthWrite: false,
    });
    this.particles = new THREE.Points(geo, mat);
    this.scene.add(this.particles);
  }

  // ═══════════════════════════════════════════════
  //  CONNECTIONS
  // ═══════════════════════════════════════════════
  private showConnections(note: NoteNode) {
    this.clearConnections();

    const connected = new Set<NoteNode>();

    for (const link of note.outLinks) {
      const target = this.noteMap.get(link.toLowerCase());
      if (target && target !== note) {
        connected.add(target);
        const conn = this.drawConnection(note, target, note.color, 0.72, "outgoing");
        if (conn) this.activeConnections.push(conn);
      }
    }

    for (const other of this.notes) {
      if (other === note) continue;
      for (const link of other.outLinks) {
        if (link.toLowerCase() === note.file.basename.toLowerCase()) {
          connected.add(other);
          const conn = this.drawConnection(other, note, other.color, 0.4, "incoming");
          if (conn) this.activeConnections.push(conn);
        }
      }
    }

    for (const other of this.notes) {
      if (other === note || connected.has(other)) continue;
      const shared = note.tags.filter(t => other.tags.includes(t));
      if (shared.length > 0) {
        const conn = this.drawConnection(note, other, new THREE.Color(0x555577), 0.15, "tag");
        if (conn) this.activeConnections.push(conn);
      }
    }

    // Dim unconnected trees
    for (const n of this.notes) {
      if (n === note || connected.has(n)) continue;
      n.group.traverse((c: any) => {
        if (c.material) {
          if (!c.material.userData) c.material.userData = {};
          if (c.material.userData.baseOp === undefined) c.material.userData.baseOp = c.material.opacity;
          c.material.opacity = 0.08;
        }
      });
    }
  }

  private drawConnection(
    from: NoteNode, to: NoteNode,
    color: THREE.Color, opacity: number,
    type: "outgoing" | "incoming" | "tag"
  ): ConnectionRef | null {
    const sy = from.treeData.height + 0.4;
    const ey = to.treeData.height + 0.4;
    const start = from.position.clone(); start.y = sy;
    const end = to.position.clone(); end.y = ey;
    const dist = start.distanceTo(end);
    const mid = start.clone().add(end).multiplyScalar(0.5);
    mid.y += 4 + dist * 0.12;

    const curve = new THREE.QuadraticBezierCurve3(start, mid, end);
    const pts = curve.getPoints(40);

    const geo = new THREE.BufferGeometry().setFromPoints(pts);
    const mat = new THREE.LineBasicMaterial({
      color, transparent: true, opacity,
      blending: THREE.AdditiveBlending, depthWrite: false,
    });
    mat.userData = { connBaseOp: opacity };
    const line = new THREE.Line(geo, mat);
    line.userData.isConnection = true;
    this.connectionGroup.add(line);

    // Invisible tube for hit detection
    let hitMesh = new THREE.Mesh();
    try {
      const tubeGeo = new THREE.TubeGeometry(curve, 20, 0.4, 4, false);
      const tubeMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false });
      hitMesh = new THREE.Mesh(tubeGeo, tubeMat);
      hitMesh.userData.isConnectionHit = true;
      this.connectionGroup.add(hitMesh);
    } catch (_) { /* ignore */ }

    return { line, hitMesh, from, to, type };
  }

  private clearConnections() {
    this.connectionGroup.traverse((c: any) => {
      if (c.geometry) c.geometry.dispose();
      if (c.material) c.material.dispose();
    });
    this.connectionGroup.clear();
    this.activeConnections = [];
    this.hoveredConnection = null;
    this.linkHoverPanel.style.display = "none";
    this.unhighlightAll();
  }

  private unhighlightAll() {
    for (const n of this.notes) {
      n.group.traverse((c: any) => {
        if (c.material && c.material.userData?.baseOp !== undefined) {
          c.material.opacity = c.material.userData.baseOp;
          delete c.material.userData.baseOp;
        }
      });
    }
  }

  // ═══════════════════════════════════════════════
  //  INTERACTION
  // ═══════════════════════════════════════════════
  private onMouseMove(e: MouseEvent) {
    const rect = this.container.getBoundingClientRect();
    this.mouse.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    this.mouse.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
  }

  private onClick(_e: MouseEvent) {
    if (this.hoveredConnection) {
      this.showConnectionPanel(this.hoveredConnection);
      return;
    }
    if (this.hoveredNote) {
      this.openNotePreview(this.hoveredNote);
      this.animateCameraTo(this.hoveredNote.position);
    }
  }

  // ── Note preview with clickable links ──
  private openNotePreview(note: NoteNode) {
    this.notePreview.style.display = "block";
    const contentEl = this.notePreview.querySelector(".garden-preview-content") as HTMLElement;
    contentEl.empty();

    const titleEl = contentEl.createEl("h2", { text: note.title });
    titleEl.style.color = note.color.getStyle();

    const metaEl = contentEl.createDiv("garden-preview-meta");
    metaEl.textContent = `📁 ${note.folder || "Root"}  ·  ${note.tags.map(t => "#" + t).join("  ")}`;

    if (note.description) {
      const descEl = contentEl.createDiv("garden-preview-description");
      descEl.textContent = note.description;
    }

    // Outgoing link chips
    if (note.outLinks.length > 0) {
      const sec = contentEl.createDiv("garden-preview-links-section");
      sec.createDiv("garden-preview-links-label").textContent = "Links to:";
      const chips = sec.createDiv("garden-preview-link-chips");
      for (const link of note.outLinks) {
        const target = this.noteMap.get(link.toLowerCase());
        const chip = chips.createEl("button", { text: link, cls: "garden-link-chip" });
        if (target) {
          chip.style.borderColor = target.color.getStyle();
          chip.style.color = target.color.getStyle();
          chip.title = target.description || target.title;
          chip.addEventListener("click", (e) => {
            e.stopPropagation();
            this.openNotePreview(target);
            this.animateCameraTo(target.position);
            this.showConnections(target);
          });
        } else {
          chip.classList.add("garden-link-chip-dead");
        }
      }
    }

    const bodyEl = contentEl.createDiv("garden-preview-body");

    this.app.vault.cachedRead(note.file).then((content) => {
      MarkdownRenderer.render(this.app, content, bodyEl, note.file.path, this);

      // Wire up internal links in rendered markdown
      setTimeout(() => {
        bodyEl.querySelectorAll("a.internal-link").forEach((a) => {
          (a as HTMLElement).style.cursor = "pointer";
          a.addEventListener("click", (e) => {
            e.preventDefault();
            e.stopPropagation();
            const href = (a as HTMLAnchorElement).getAttribute("data-href") ||
              (a as HTMLAnchorElement).getAttribute("href") || "";
            const baseName = href.split("#")[0].split("|")[0].toLowerCase();
            const target = this.noteMap.get(baseName);
            if (target) {
              this.openNotePreview(target);
              this.animateCameraTo(target.position);
              this.showConnections(target);
            }
          });
        });
      }, 150);
    });

    const btnRow = contentEl.createDiv("garden-preview-btn-row");
    const openBtn = btnRow.createEl("button", { text: "Open in Editor", cls: "garden-open-btn" });
    openBtn.addEventListener("click", () => {
      this.app.workspace.getLeaf("tab").openFile(note.file);
    });
  }

  // ── Connection arc panel (from → to) ──
  private showConnectionPanel(conn: ConnectionRef) {
    const panel = this.linkHoverPanel;
    panel.empty();
    panel.style.display = "block";

    const typeLabel: Record<string, string> = {
      outgoing: "Wiki-link →",
      incoming: "← Incoming link",
      tag: "Shared tags",
    };

    const label = panel.createDiv("garden-link-conn-label");
    label.textContent = typeLabel[conn.type];

    const row = panel.createDiv("garden-link-conn-row");

    const fromBtn = row.createEl("button", { text: conn.from.title, cls: "garden-conn-node-btn" });
    fromBtn.style.borderColor = conn.from.color.getStyle();
    fromBtn.style.color = conn.from.color.getStyle();
    fromBtn.title = conn.from.description;
    fromBtn.addEventListener("click", () => {
      panel.style.display = "none";
      this.openNotePreview(conn.from);
      this.animateCameraTo(conn.from.position);
      this.showConnections(conn.from);
    });

    const arrow = row.createDiv("garden-conn-arrow");
    arrow.textContent = conn.type === "incoming" ? "←" : "→";

    const toBtn = row.createEl("button", { text: conn.to.title, cls: "garden-conn-node-btn" });
    toBtn.style.borderColor = conn.to.color.getStyle();
    toBtn.style.color = conn.to.color.getStyle();
    toBtn.title = conn.to.description;
    toBtn.addEventListener("click", () => {
      panel.style.display = "none";
      this.openNotePreview(conn.to);
      this.animateCameraTo(conn.to.position);
      this.showConnections(conn.to);
    });

    const close = panel.createDiv("garden-conn-close");
    close.textContent = "✕";
    close.addEventListener("click", () => { panel.style.display = "none"; });
  }

  private focusNote(note: NoteNode) {
    this.animateCameraTo(note.position);
    this.showConnections(note);
    this.showInfoPanel(note);
    this.hoveredNote = note;
  }

  private animateCameraTo(target: THREE.Vector3) {
    const dir = new THREE.Vector3().subVectors(this.camera.position, target).normalize();
    const finalPos = target.clone().add(dir.multiplyScalar(18));
    finalPos.y = Math.max(finalPos.y, 10);

    this.controls.autoRotate = false;
    const startPos = this.camera.position.clone();
    const startTarget = this.controls.target.clone();
    const endTarget = target.clone(); endTarget.y += 4;

    let t = 0;
    const step = () => {
      t += 0.022;
      if (t >= 1) {
        this.controls.autoRotate = true;
        this.controls.autoRotateSpeed = 0.1;
        return;
      }
      const ease = 1 - Math.pow(1 - t, 3);
      this.camera.position.lerpVectors(startPos, finalPos, ease);
      this.controls.target.lerpVectors(startTarget, endTarget, ease);
      requestAnimationFrame(step);
    };
    step();
  }

  private updateRaycast() {
    this.raycaster.setFromCamera(this.mouse, this.camera);

    // 1. Check connection hit meshes first
    const connMeshes: THREE.Mesh[] = this.activeConnections
      .map(c => c.hitMesh)
      .filter(m => m.geometry && m.geometry.attributes.position);

    let closestConn: ConnectionRef | null = null;
    let closestConnDist = Infinity;

    if (connMeshes.length > 0) {
      const hits = this.raycaster.intersectObjects(connMeshes, false);
      if (hits.length > 0) {
        const hit = hits[0];
        const conn = this.activeConnections.find(c => c.hitMesh === hit.object);
        if (conn && hit.distance < closestConnDist) {
          closestConnDist = hit.distance;
          closestConn = conn;
        }
      }
    }

    if (closestConn !== this.hoveredConnection) {
      // Reset previous line brightness
      if (this.hoveredConnection) {
        const mat = this.hoveredConnection.line.material as THREE.LineBasicMaterial;
        mat.opacity = mat.userData.connBaseOp || 0.4;
      }
      this.hoveredConnection = closestConn;
      if (closestConn) {
        // Brighten hovered connection
        const mat = closestConn.line.material as THREE.LineBasicMaterial;
        mat.opacity = 1.0;
        this.container.style.cursor = "pointer";
        return;
      }
    }

    if (this.hoveredConnection) {
      this.container.style.cursor = "pointer";
      return;
    }

    // 2. Check note groups
    let closest: NoteNode | null = null;
    let closestDist = Infinity;

    for (const note of this.notes) {
      const meshes: THREE.Object3D[] = [];
      note.group.traverse((c: any) => {
        if (c.isMesh || c.isLine) meshes.push(c);
      });
      const hits = this.raycaster.intersectObjects(meshes, false);
      if (hits.length > 0 && hits[0].distance < closestDist) {
        closestDist = hits[0].distance;
        closest = note;
      }
    }

    if (closest !== this.hoveredNote) {
      if (closest) {
        this.hoveredNote = closest;
        this.showInfoPanel(closest);
        this.showConnections(closest);
        this.container.style.cursor = "pointer";
      } else {
        this.hoveredNote = null;
        this.hideInfoPanel();
        this.clearConnections();
        this.container.style.cursor = "default";
      }
    }
  }

  private showInfoPanel(note: NoteNode) {
    this.infoPanel.style.display = "block";
    this.infoPanel.innerHTML = "";

    const folder = this.infoPanel.createDiv("garden-info-folder");
    folder.textContent = note.folder || "Root";
    folder.style.color = note.color.getStyle();

    const title = this.infoPanel.createEl("h3");
    title.textContent = note.title;
    title.style.color = note.color.getStyle();

    if (note.description) {
      const desc = this.infoPanel.createDiv("garden-info-desc");
      desc.textContent = note.description;
    } else {
      const stripped = note.content
        .replace(/^---[\s\S]*?---\n?/, "")
        .replace(/^#+\s+.+/m, "")
        .trim();
      const firstMeaningful = stripped.split("\n").find(l => l.trim().length > 10) || "";
      if (firstMeaningful) {
        const desc = this.infoPanel.createDiv("garden-info-desc");
        desc.textContent = firstMeaningful.replace(/\*\*|__|\[\[|\]\]/g, "").substring(0, 180);
      }
    }

    if (note.tags.length > 0) {
      const tagsEl = this.infoPanel.createDiv("garden-info-tags");
      for (const t of note.tags) {
        const tag = tagsEl.createEl("span", { text: "#" + t, cls: "garden-info-tag" });
        tag.style.color = note.color.getStyle();
      }
    }

    const links = note.outLinks.length;
    if (links > 0) {
      this.infoPanel.createDiv("garden-info-links").textContent =
        `${links} link${links > 1 ? "s" : ""} out`;
    }

    this.infoPanel.createDiv("garden-info-hint").textContent =
      "Click to read · hover arc to follow";
  }

  private hideInfoPanel() {
    this.infoPanel.style.display = "none";
  }

  // ═══════════════════════════════════════════════
  //  SIDEBAR FILTERS
  // ═══════════════════════════════════════════════
  private filterNotes() {
    const q = this.sidebarSearch.value.toLowerCase();
    for (const n of this.notes) {
      const match = !q ||
        n.title.toLowerCase().includes(q) ||
        n.folder.toLowerCase().includes(q) ||
        n.tags.some(t => t.toLowerCase().includes(q)) ||
        n.content.toLowerCase().includes(q);
      n.group.visible = match;
    }
  }

  private focusFolder(folder: string) {
    const folderNotes = this.notes.filter(n => n.folder === folder);
    if (!folderNotes.length) return;
    const center = new THREE.Vector3();
    for (const n of folderNotes) center.add(n.position);
    center.divideScalar(folderNotes.length);
    this.animateCameraTo(center);
    this.highlightFolder(folder);
  }

  private highlightFolder(folder: string) {
    for (const n of this.notes) {
      const dim = n.folder !== folder;
      n.group.traverse((c: any) => {
        if (c.material) {
          if (!c.material.userData) c.material.userData = {};
          if (c.material.userData.baseOp === undefined) c.material.userData.baseOp = c.material.opacity;
          c.material.opacity = dim ? 0.08 : c.material.userData.baseOp;
        }
      });
    }
  }

  private focusTag(tag: string) {
    const tagNotes = this.notes.filter(n => n.tags.includes(tag));
    if (!tagNotes.length) return;
    const center = new THREE.Vector3();
    for (const n of tagNotes) center.add(n.position);
    center.divideScalar(tagNotes.length);
    this.animateCameraTo(center);
    this.highlightTag(tag);
  }

  private highlightTag(tag: string) {
    for (const n of this.notes) {
      const has = n.tags.includes(tag);
      n.group.traverse((c: any) => {
        if (c.material) {
          if (!c.material.userData) c.material.userData = {};
          if (c.material.userData.baseOp === undefined) c.material.userData.baseOp = c.material.opacity;
          c.material.opacity = has ? c.material.userData.baseOp : 0.08;
        }
      });
    }
  }

  // ═══════════════════════════════════════════════
  //  ANIMATION
  // ═══════════════════════════════════════════════
  private animate() {
    this.animFrameId = requestAnimationFrame(() => this.animate());
    const elapsed = this.clock.getElapsedTime();

    // Particles
    const posArr = this.particles.geometry.attributes.position.array as Float32Array;
    for (let i = 0; i < this.particleSpeeds.length; i++) {
      posArr[i * 3 + 1] += this.particleSpeeds[i];
      posArr[i * 3] += Math.sin(elapsed * 0.5 + i) * 0.003;
      if (posArr[i * 3 + 1] > 50) {
        posArr[i * 3 + 1] = 0;
        posArr[i * 3] = (Math.random() - 0.5) * 120;
        posArr[i * 3 + 2] = (Math.random() - 0.5) * 120;
      }
    }
    this.particles.geometry.attributes.position.needsUpdate = true;

    // Tree sway + top node pulse
    this.notes.forEach((note, i) => {
      note.group.rotation.y = Math.sin(elapsed * 0.3 + i * 0.7) * 0.01;
      note.group.position.y = note.position.y + Math.sin(elapsed * 0.5 + i * 1.3) * 0.05;
      if (note.topNode) {
        const pulse = 0.82 + 0.18 * Math.sin(elapsed * 2.2 + i * 0.9);
        (note.topNode.material as THREE.MeshBasicMaterial).opacity = pulse;
        note.topNode.scale.setScalar(1 + 0.07 * Math.sin(elapsed * 2.2 + i * 0.9));
      }
    });

    // Connection glow pulse
    this.connectionGroup.children.forEach((child: any, i) => {
      if (child.isLine && child.material) {
        const base = child.material.userData?.connBaseOp ?? child.material.opacity;
        child.material.userData.connBaseOp = base;
        child.material.opacity = base * (0.55 + 0.45 * Math.sin(elapsed * 2.5 + i));
      }
    });

    this.updateRaycast();
    this.controls.update();
    this.composer.render();
  }

  // ═══════════════════════════════════════════════
  //  RESIZE
  // ═══════════════════════════════════════════════
  private handleResize() {
    if (!this.container) return;
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    if (!w || !h) return;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.composer.setSize(w, h);
  }
}
