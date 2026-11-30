import type { Scene } from "./scene";

/** One camera for several views of the same thing: turn one and the others turn. */
export class CamLink {
  private scenes = new Set<Scene>();
  private lead: Scene | null = null;

  join(s: Scene): () => void {
    this.scenes.add(s);
    return () => {
      this.scenes.delete(s);
      if (this.lead === s) this.lead = null;
    };
  }
  /** It has a model now. The first one's view is everybody's. */
  placed(s: Scene): void {
    if (this.lead && this.lead !== s && this.scenes.has(this.lead)) s.follow(this.lead);
    else this.lead = s;
  }
  /** A hand moved this one. */
  moved(s: Scene): void {
    this.lead = s;
    for (const o of this.scenes) if (o !== s) o.follow(s);
  }
}
