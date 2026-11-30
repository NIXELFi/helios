// Opening a plugin, for both looks. Every rule about WHAT may run lives here, so
// a second front door cannot skip one.

import type { AvailablePlugin } from "../data/useMarketplace";
import type { ReviewItem } from "../data/useReview";
import type { BundledPlugin } from "../bundled";
import { hasHighTrust } from "../components/PermissionList";
import { isMarketplaceDemo, demoLaunchUrl } from "../data/demoStore";
import { installedBaseUrl, loadPlugin, type LoadedPlugin } from "./loader";

/** An installed plugin, or a reviewer's test-drive of a pending one. */
export async function launchInstalled(p: Pick<AvailablePlugin, "id" | "installedVersion" | "isPreview">): Promise<LoadedPlugin> {
  // DEV preview: only the bundled example has a real, openable bundle; the rest
  // would need the verified-install runtime (gated on the 0.2 nav guard).
  const demo = isMarketplaceDemo();
  const baseUrl = demo ? demoLaunchUrl(p.id) : installedBaseUrl(p.id);
  if (!baseUrl) throw new Error("Preview mode: launching runs the sandboxed add-on in the full runtime.");
  const loaded = await loadPlugin(baseUrl);
  // The server records an install before the download, so a failed download
  // leaves the row naming a version the disk does not have. Never run the old
  // bytes under the new label.
  if (!demo && p.installedVersion && loaded.manifest.version !== p.installedVersion) {
    throw new Error(
      `this computer has v${loaded.manifest.version}, not v${p.installedVersion}. ` +
        (p.isPreview ? "Run Test-drive again from Review." : "Install it again to finish the update."),
    );
  }
  return loaded;
}

/** A reviewer opening the pending build they just installed. */
export async function launchPreview(item: Pick<ReviewItem, "pluginId" | "version">): Promise<LoadedPlugin> {
  const loaded = await loadPlugin(installedBaseUrl(item.pluginId));
  if (loaded.manifest.version !== item.version) {
    throw new Error(
      `the installed copy is v${loaded.manifest.version}, not the pending v${item.version} - run Test-drive again`,
    );
  }
  return loaded;
}

/**
 * A plugin that ships with Helios. No consent (it is our own code, reviewed at
 * build time), so its permissions are bounded here instead: a bundled plugin is
 * Tier 0 or 1 only, and anything higher must be published, reviewed and
 * installed with consent.
 */
export async function launchBundled(bp: Pick<BundledPlugin, "baseUrl">): Promise<LoadedPlugin> {
  const loaded = await loadPlugin(bp.baseUrl);
  if (hasHighTrust(loaded.manifest.permissions)) {
    throw new Error(
      "this bundled add-on declares a high-trust (Tier-2) permission, which bundled add-ons " +
        "are not allowed to hold: it must be published to the marketplace and installed with consent",
    );
  }
  return loaded;
}
