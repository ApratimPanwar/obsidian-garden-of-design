import { Plugin, WorkspaceLeaf } from "obsidian";
import { GardenView, VIEW_TYPE_GARDEN } from "./GardenView";

export default class GardenOfDesignPlugin extends Plugin {
  async onload() {
    this.registerView(VIEW_TYPE_GARDEN, (leaf) => new GardenView(leaf, this));

    this.addRibbonIcon("flower", "Garden of Design", () => {
      this.activateView();
    });

    this.addCommand({
      id: "open-garden",
      name: "Open Garden View",
      callback: () => this.activateView(),
    });
  }

  async activateView() {
    const { workspace } = this.app;
    let leaf: WorkspaceLeaf | null = null;
    const leaves = workspace.getLeavesOfType(VIEW_TYPE_GARDEN);

    if (leaves.length > 0) {
      leaf = leaves[0];
    } else {
      leaf = workspace.getLeaf("tab");
      if (leaf) await leaf.setViewState({ type: VIEW_TYPE_GARDEN, active: true });
    }
    if (leaf) workspace.revealLeaf(leaf);
  }

  onunload() {}
}
