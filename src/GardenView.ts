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
  outLinks: string[];   // basenames of linked notes
  content: string;
  group: THREE.Group;
  treeData: { maxScale: number };
  position: THREE.Vector3;
  color: THREE.Color;
}

// ── Color palette per folder ──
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

// ── Seeded random ──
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
  private raycaster = new THREE.Raycaster();
  private mouse = new THREE.Vector2(-999, -999);
  private hoveredNote: NoteNode | null = null;
  private connectionGroup = new THREE.Group();
  private particles!: THREE.Points;
  private particleSpeeds: number[] = [];
  private animFrameId = 0;

  // UI elements
  private infoPanel!: HTMLElement;
  private notePreview!: HTMLElement;
  private sidebar!: HTMLElement;
  private folderList!: HTMLElement;
  private tagList!: HTMLElement;
  private searchInput!: HTMLInputElement;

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

    // Main layout
    this.sidebar = root.createDiv("garden-sidebar");
    const main = root.createDiv("garden-main");
    this.container = main.createDiv("garden-canvas-wrap");

    // Sidebar: search, folders, tags
    this.buildSidebar();

    // Info panel (hover)
    this.infoPanel = main.createDiv("garden-info-panel");
    this.infoPanel.style.display = "none";

    // Note preview panel (click)
    this.notePreview = main.createDiv("garden-note-preview");
    this.notePreview.style.display = "none";
    const closeBtn = this.notePreview.createDiv("garden-preview-close");
    closeBtn.textContent = "✕";
    closeBtn.addEventListener("click", () => {
      this.notePreview.style.display = "none";
    });
    this.notePreview.createDiv("garden-preview-content");

    // Init Three.js
    this.initThree();

    // Parse vault and build garden
    await this.parseVault();
    this.buildGarden();
    this.buildParticles();
    this.populateSidebar();

    // Events
    this.container.addEventListener("mousemove", this.onMouseMove.bind(this));
    this.container.addEventListener("click", this.onClick.bind(this));
    window.addEventListener("resize", this.handleResize.bind(this));

    // Start animation
    this.animate();
  }

  async onClose() {
    cancelAnimationFrame(this.animFrameId);
    this.renderer?.dispose();
    this.scene?.traverse((obj) => {
      if ((obj as any).geometry) (obj as any).geometry.dispose();
      if ((obj as any).material) {
        const mat = (obj as any).material;
        if (Array.isArray(mat)) mat.forEach((m: any) => m.dispose());
        else mat.dispose();
      }
    });
    window.removeEventListener("resize", this.handleResize.bind(this));
  }

  // ═══════════════════════════════════════════════
  //  SIDEBAR
  // ═══════════════════════════════════════════════
  private buildSidebar() {
    const header = this.sidebar.createDiv("garden-sidebar-header");
    header.createEl("h3", { text: "🌿 Garden of Design" });

    // Search
    const searchWrap = this.sidebar.createDiv("garden-search-wrap");
    this.searchInput = searchWrap.createEl("input", {
      type: "text",
      placeholder: "Search notes...",
      cls: "garden-search",
    });
    this.searchInput.addEventListener("input", () => this.filterNotes());

    // Folders
    this.sidebar.createEl("h4", { text: "Courses", cls: "garden-sidebar-section" });
    this.folderList = this.sidebar.createDiv("garden-folder-list");

    // Tags
    this.sidebar.createEl("h4", { text: "Tags", cls: "garden-sidebar-section" });
    this.tagList = this.sidebar.createDiv("garden-tag-list");

    // Legend
    this.sidebar.createEl("h4", { text: "Legend", cls: "garden-sidebar-section" });
    const legend = this.sidebar.createDiv("garden-legend");
    legend.createDiv("garden-legend-item").innerHTML =
      '<span style="color:#ff8c42">●</span> Click tree → open note';
    legend.createDiv("garden-legend-item").innerHTML =
      '<span style="color:#4ECDC4">●</span> Hover → see connections';
    legend.createDiv("garden-legend-item").innerHTML =
      '<span style="color:#DDA0DD">●</span> Lines = wiki-links';
  }

  private populateSidebar() {
    // Folders
    const folders = [...new Set(this.notes.map((n) => n.folder))].sort();
    this.folderList.empty();
    for (const f of folders) {
      const color = getFolderColor(f);
      const el = this.folderList.createDiv("garden-folder-item");
      el.innerHTML = `<span class="garden-dot" style="background:${color}"></span>${f || "Root"}`;
      el.addEventListener("click", () => this.focusFolder(f));
      el.addEventListener("mouseenter", () => this.highlightFolder(f));
      el.addEventListener("mouseleave", () => this.unhighlightAll());
    }

    // Tags
    const tagCounts = new Map<string, number>();
    for (const n of this.notes) {
      for (const t of n.tags) {
        tagCounts.set(t, (tagCounts.get(t) || 0) + 1);
      }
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

      // Extract tags from frontmatter and inline
      const tags: string[] = [];
      if (meta?.frontmatter?.tags) {
        const ft = meta.frontmatter.tags;
        if (Array.isArray(ft)) tags.push(...ft);
        else if (typeof ft === "string") tags.push(...ft.split(",").map((t: string) => t.trim()));
      }
      if (meta?.tags) {
        for (const t of meta.tags) {
          tags.push(t.tag.replace(/^#/, ""));
        }
      }

      // Extract wiki-links
      const outLinks: string[] = [];
      if (meta?.links) {
        for (const link of meta.links) {
          outLinks.push(link.link.split("#")[0].split("|")[0]);
        }
      }

      // Folder = parent folder name
      const parts = file.path.split("/");
      const folder = parts.length > 1 ? parts[parts.length - 2] : "";

      this.notes.push({
        file,
        title: file.basename,
        folder,
        tags,
        outLinks,
        content: content.substring(0, 500),
        group: new THREE.Group(),
        treeData: { maxScale: 1 },
        position: new THREE.Vector3(),
        color: new THREE.Color(getFolderColor(folder)),
      });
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
    this.controls.minDistance = 10;
    this.controls.maxDistance = 150;
    this.controls.target.set(0, 8, 0);

    // Lights
    const ambient = new THREE.AmbientLight(0x222233, 0.5);
    this.scene.add(ambient);
    const dirLight = new THREE.DirectionalLight(0xffffff, 0.3);
    dirLight.position.set(10, 30, 20);
    this.scene.add(dirLight);

    // Ground plane
    const groundGeo = new THREE.PlaneGeometry(200, 200);
    const groundMat = new THREE.MeshStandardMaterial({
      color: 0x0a0a12, roughness: 1, metalness: 0,
    });
    const ground = new THREE.Mesh(groundGeo, groundMat);
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.5;
    this.scene.add(ground);

    // Bloom
    const renderPass = new RenderPass(this.scene, this.camera);
    const bloomPass = new UnrealBloomPass(
      new THREE.Vector2(w, h), 0.8, 0.4, 0.3
    );
    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(renderPass);
    this.composer.addPass(bloomPass);

    // Connection group
    this.scene.add(this.connectionGroup);
  }

  // ═══════════════════════════════════════════════
  //  TREE GENERATION
  // ═══════════════════════════════════════════════
  private buildGarden() {
    // Group notes by folder for cluster positioning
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
        const branchCount = 3 + Math.floor(rand() * 4);
        this.createTree(note, treeHeight, branchCount, rand);

        this.scene.add(note.group);
      });

      // Folder label sprite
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

    // Branches
    this.createBranch(group, note, new THREE.Vector3(0, height, 0), height * 0.5, branches, 0, rand);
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

      // Branch line
      const pts = [origin, endPt];
      const geo = new THREE.BufferGeometry().setFromPoints(pts);
      const mat = new THREE.LineBasicMaterial({
        color: color.clone().multiplyScalar(0.6 + depth * 0.1),
        transparent: true, opacity: 0.7 - depth * 0.15,
      });
      const line = new THREE.Line(geo, mat);
      line.userData.noteId = note.file.path;
      group.add(line);

      // Leaf/glow at branch tip
      if (depth >= 1) {
        const leafGeo = new THREE.SphereGeometry(0.15 + rand() * 0.25, 6, 6);
        const leafMat = new THREE.MeshBasicMaterial({
          color, transparent: true, opacity: 0.5 + rand() * 0.3,
          blending: THREE.AdditiveBlending,
        });
        const leaf = new THREE.Mesh(leafGeo, leafMat);
        leaf.position.copy(endPt);
        leaf.userData.noteId = note.file.path;
        group.add(leaf);
      }

      // Recurse
      const subCount = Math.max(1, count - 1);
      this.createBranch(group, note, endPt, length * 0.6, subCount, depth + 1, rand);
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
  //  CONNECTIONS (wiki-links between notes)
  // ═══════════════════════════════════════════════
  private showConnections(note: NoteNode) {
    this.clearConnections();

    const noteMap = new Map<string, NoteNode>();
    for (const n of this.notes) {
      noteMap.set(n.file.basename.toLowerCase(), n);
      noteMap.set(n.file.path.toLowerCase(), n);
    }

    const connected = new Set<NoteNode>();

    // Outgoing links
    for (const link of note.outLinks) {
      const target = noteMap.get(link.toLowerCase());
      if (target && target !== note) {
        connected.add(target);
        this.drawConnection(note, target, note.color, 0.6);
      }
    }

    // Incoming links (notes that link TO this note)
    for (const other of this.notes) {
      if (other === note) continue;
      for (const link of other.outLinks) {
        if (link.toLowerCase() === note.file.basename.toLowerCase()) {
          connected.add(other);
          this.drawConnection(other, note, other.color, 0.3);
        }
      }
    }

    // Shared tags
    for (const other of this.notes) {
      if (other === note || connected.has(other)) continue;
      const shared = note.tags.filter((t) => other.tags.includes(t));
      if (shared.length > 0) {
        this.drawConnection(note, other, new THREE.Color(0x666666), 0.15);
      }
    }

    // Dim non-connected trees
    for (const n of this.notes) {
      if (n === note || connected.has(n)) {
        n.group.traverse((c) => {
          if ((c as any).material) (c as any).material.opacity = (c as any).material.userData?.baseOp ?? (c as any).material.opacity;
        });
      } else {
        n.group.traverse((c) => {
          if ((c as any).material) {
            if (!(c as any).material.userData) (c as any).material.userData = {};
            if ((c as any).material.userData.baseOp === undefined) (c as any).material.userData.baseOp = (c as any).material.opacity;
            (c as any).material.opacity = 0.08;
          }
        });
      }
    }
  }

  private drawConnection(from: NoteNode, to: NoteNode, color: THREE.Color, opacity: number) {
    const start = from.position.clone();
    start.y += 4;
    const end = to.position.clone();
    end.y += 4;
    const mid = start.clone().add(end).multiplyScalar(0.5);
    mid.y += 3 + start.distanceTo(end) * 0.1;

    const curve = new THREE.QuadraticBezierCurve3(start, mid, end);
    const points = curve.getPoints(30);
    const geo = new THREE.BufferGeometry().setFromPoints(points);
    const mat = new THREE.LineBasicMaterial({
      color, transparent: true, opacity,
      blending: THREE.AdditiveBlending, depthWrite: false,
    });
    this.connectionGroup.add(new THREE.Line(geo, mat));
  }

  private clearConnections() {
    this.connectionGroup.traverse((c) => {
      if ((c as any).geometry) (c as any).geometry.dispose();
      if ((c as any).material) (c as any).material.dispose();
    });
    this.connectionGroup.clear();
    this.unhighlightAll();
  }

  private unhighlightAll() {
    for (const n of this.notes) {
      n.group.traverse((c) => {
        if ((c as any).material && (c as any).material.userData?.baseOp !== undefined) {
          (c as any).material.opacity = (c as any).material.userData.baseOp;
          delete (c as any).material.userData.baseOp;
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

  private onClick(e: MouseEvent) {
    if (!this.hoveredNote) return;

    const note = this.hoveredNote;

    // Show note preview
    this.notePreview.style.display = "block";
    const contentEl = this.notePreview.querySelector(".garden-preview-content") as HTMLElement;
    contentEl.empty();

    const titleEl = contentEl.createEl("h2", { text: note.title });
    titleEl.style.color = note.color.getStyle();

    const metaEl = contentEl.createDiv("garden-preview-meta");
    metaEl.textContent = `📁 ${note.folder || "Root"} · ${note.tags.map((t) => "#" + t).join(" ")}`;

    const bodyEl = contentEl.createDiv("garden-preview-body");

    // Render the note content as markdown
    this.app.vault.cachedRead(note.file).then((content) => {
      MarkdownRenderer.render(this.app, content, bodyEl, note.file.path, this);
    });

    // "Open in editor" button
    const openBtn = contentEl.createEl("button", { text: "Open in Editor", cls: "garden-open-btn" });
    openBtn.addEventListener("click", () => {
      this.app.workspace.getLeaf("tab").openFile(note.file);
    });

    // Animate camera to tree
    this.animateCameraTo(note.position);
  }

  private animateCameraTo(target: THREE.Vector3) {
    const dest = target.clone();
    dest.y += 10;
    const dir = dest.clone().sub(this.camera.position).normalize();
    const finalPos = target.clone().sub(dir.multiplyScalar(-20));
    finalPos.y = Math.max(finalPos.y, 10);

    this.controls.autoRotate = false;

    const startPos = this.camera.position.clone();
    const startTarget = this.controls.target.clone();
    const endTarget = target.clone();
    endTarget.y += 5;

    let t = 0;
    const animStep = () => {
      t += 0.02;
      if (t > 1) {
        this.controls.autoRotate = true;
        this.controls.autoRotateSpeed = 0.1;
        return;
      }
      const ease = 1 - Math.pow(1 - t, 3);
      this.camera.position.lerpVectors(startPos, finalPos, ease);
      this.controls.target.lerpVectors(startTarget, endTarget, ease);
      requestAnimationFrame(animStep);
    };
    animStep();
  }

  private updateRaycast() {
    this.raycaster.setFromCamera(this.mouse, this.camera);

    let closest: NoteNode | null = null;
    let closestDist = Infinity;

    for (const note of this.notes) {
      const meshes: THREE.Object3D[] = [];
      note.group.traverse((c) => {
        if ((c as any).isMesh || (c as any).isLine) meshes.push(c);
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

    // Show first ~200 chars of content
    const preview = note.content.replace(/^---[\s\S]*?---\n?/, "").substring(0, 200);
    const desc = this.infoPanel.createDiv("garden-info-desc");
    desc.textContent = preview + (preview.length >= 200 ? "..." : "");

    // Tags
    if (note.tags.length > 0) {
      const tagsEl = this.infoPanel.createDiv("garden-info-tags");
      for (const t of note.tags) {
        const tag = tagsEl.createEl("span", { text: "#" + t, cls: "garden-info-tag" });
        tag.style.color = note.color.getStyle();
      }
    }

    // Links count
    const links = note.outLinks.length;
    if (links > 0) {
      const linksEl = this.infoPanel.createDiv("garden-info-links");
      linksEl.textContent = `${links} outgoing link${links > 1 ? "s" : ""}`;
    }

    this.infoPanel.createDiv("garden-info-hint").textContent = "Click to read full note";
  }

  private hideInfoPanel() {
    this.infoPanel.style.display = "none";
  }

  // ═══════════════════════════════════════════════
  //  SIDEBAR INTERACTIONS
  // ═══════════════════════════════════════════════
  private filterNotes() {
    const q = this.searchInput.value.toLowerCase();
    for (const n of this.notes) {
      const match = !q ||
        n.title.toLowerCase().includes(q) ||
        n.folder.toLowerCase().includes(q) ||
        n.tags.some((t) => t.toLowerCase().includes(q)) ||
        n.content.toLowerCase().includes(q);
      n.group.visible = match;
    }
  }

  private focusFolder(folder: string) {
    const folderNotes = this.notes.filter((n) => n.folder === folder);
    if (folderNotes.length === 0) return;

    const center = new THREE.Vector3();
    for (const n of folderNotes) center.add(n.position);
    center.divideScalar(folderNotes.length);

    this.animateCameraTo(center);
    this.highlightFolder(folder);
  }

  private highlightFolder(folder: string) {
    for (const n of this.notes) {
      const dim = n.folder !== folder;
      n.group.traverse((c) => {
        if ((c as any).material) {
          if (!(c as any).material.userData) (c as any).material.userData = {};
          if ((c as any).material.userData.baseOp === undefined) (c as any).material.userData.baseOp = (c as any).material.opacity;
          (c as any).material.opacity = dim ? 0.08 : (c as any).material.userData.baseOp;
        }
      });
    }
  }

  private focusTag(tag: string) {
    const tagNotes = this.notes.filter((n) => n.tags.includes(tag));
    if (tagNotes.length === 0) return;

    const center = new THREE.Vector3();
    for (const n of tagNotes) center.add(n.position);
    center.divideScalar(tagNotes.length);

    this.animateCameraTo(center);
    this.highlightTag(tag);
  }

  private highlightTag(tag: string) {
    for (const n of this.notes) {
      const hasTag = n.tags.includes(tag);
      n.group.traverse((c) => {
        if ((c as any).material) {
          if (!(c as any).material.userData) (c as any).material.userData = {};
          if ((c as any).material.userData.baseOp === undefined) (c as any).material.userData.baseOp = (c as any).material.opacity;
          (c as any).material.opacity = hasTag ? (c as any).material.userData.baseOp : 0.08;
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

    // Tree sway
    this.notes.forEach((note, i) => {
      note.group.rotation.y = Math.sin(elapsed * 0.3 + i * 0.7) * 0.01;
      note.group.position.y = note.position.y + Math.sin(elapsed * 0.5 + i * 1.3) * 0.05;
    });

    // Connection glow pulse
    this.connectionGroup.children.forEach((child, i) => {
      if ((child as any).material) {
        const base = (child as any).material.userData?.connBaseOp || (child as any).material.opacity;
        if (!(child as any).material.userData) (child as any).material.userData = {};
        (child as any).material.userData.connBaseOp = base;
        (child as any).material.opacity = base * (0.6 + 0.4 * Math.sin(elapsed * 2.5 + i));
      }
    });

    // Raycasting
    this.updateRaycast();

    // Controls & render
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
    if (w === 0 || h === 0) return;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.composer.setSize(w, h);
  }
}
