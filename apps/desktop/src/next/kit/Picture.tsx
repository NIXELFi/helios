import { forwardRef, memo, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import {
  IconAssembly, IconChartLine, IconCube, IconCube3dSphere, IconFile, IconFileSpreadsheet, IconFileText, IconFileVector,
  IconFileZip, IconFolder, IconPhoto, type TablerIcon,
} from "@tabler/icons-react";
import { cx } from "./cx";
import { Icon } from "./Icon";
import { needsLightBacking, usePartPreview, type PartPreview } from "../../modules/vault/data/usePartPreview";
import { useDimPicture } from "./pictureTone";
import { subscribeTheme, currentTheme } from "@helios/ui";
import { useSyncExternalStore } from "react";

const KIND: Record<string, [TablerIcon, string]> = {
  sldprt: [IconCube, "Part"], sldasm: [IconAssembly, "Assembly"], slddrw: [IconFileVector, "Drawing"],
  step: [IconCube3dSphere, "STEP"], stp: [IconCube3dSphere, "STEP"], iges: [IconCube3dSphere, "IGES"], x_t: [IconCube3dSphere, "Parasolid"], stl: [IconCube3dSphere, "STL"],
  xlsx: [IconFileSpreadsheet, "Sheet"], xls: [IconFileSpreadsheet, "Sheet"], csv: [IconChartLine, "CSV"], ld: [IconChartLine, "MoTeC log"], llgx: [IconChartLine, "Link log"],
  pdf: [IconFileText, "PDF"], docx: [IconFileText, "Document"], doc: [IconFileText, "Document"], md: [IconFileText, "Note"], txt: [IconFileText, "Text"],
  dxf: [IconFileVector, "DXF"], dwg: [IconFileVector, "DWG"], png: [IconPhoto, "Picture"], jpg: [IconPhoto, "Picture"], jpeg: [IconPhoto, "Picture"],
  zip: [IconFileZip, "Archive"], wbpz: [IconFileZip, "Solver archive"],
};

export function fileKind(name: string): { icon: TablerIcon; ext: string; word: string } {
  const i = name.lastIndexOf(".");
  const ext = i > 0 ? name.slice(i + 1) : "";
  const k = KIND[ext.toLowerCase()];
  return { icon: k?.[0] ?? IconFile, ext, word: k?.[1] ?? (ext ? ext.toUpperCase() : "File") };
}

/** What a file with no picture looks like. A normal state: no words about it. */
export function KindTile({ name, icon, label, mini }: { name?: string; icon?: TablerIcon; label?: string; mini?: boolean }) {
  const k = name ? fileKind(name) : null;
  return (
    <span className="nx-kt">
      <Icon as={icon ?? k?.icon ?? IconFile} size={mini ? 14 : 24} stroke={1.5} />
      {!mini && (label ?? k?.ext) && <i>{label ?? k?.ext}</i>}
    </span>
  );
}
export const FolderTile = ({ mini }: { mini?: boolean }) => <KindTile icon={IconFolder} mini={mini} />;

export interface PictureProps {
  /** Any image; leave out for a kind tile. */
  src?: string | null;
  /** cutout on the thumb field, sheet with a hairline and no shadow, plain as it is. */
  kind?: PartPreview["kind"];
  /** A nearly black thing (a car of thin tubes) gets a lighter ground in the dark theme. Its own colors are never changed. */
  light?: boolean;
  natural?: { width: number; height: number } | null;
  /** For the kind tile. */
  name?: string;
  tile?: ReactNode;
  mini?: boolean;
  dashed?: boolean;
  /** Marks on the picture: what is here at the start, who at the end. */
  here?: ReactNode;
  withWho?: ReactNode;
  className?: string;
  style?: CSSProperties;
  alt?: string;
}

/** Fills its box and reserves it: nothing shifts when a picture arrives. */
export const Picture = memo(forwardRef<HTMLSpanElement, PictureProps>(function Picture({ src, kind = "cutout", light, natural, name, tile, mini, dashed, here, withWho, className, style, alt = "" }, ref) {
  const [bad, setBad] = useState(false);
  const show = src && !bad;
  return (
    <span ref={ref} className={cx("nx-pic", show && `nx-is-${kind}`, show && light && "nx-lightpatch", mini && "nx-mini", dashed && "nx-dashed", className)} style={style}>
      {show ? (
        <img
          src={src}
          alt={alt}
          draggable={false}
          loading="lazy"
          decoding="async"
          onError={() => setBad(true)}
          style={natural ? { maxWidth: `min(100%, ${Math.round(natural.width * 1.5)}px)`, maxHeight: `min(100%, ${Math.round(natural.height * 1.5)}px)` } : undefined}
        />
      ) : (
        (tile ?? <KindTile name={name} mini={mini} />)
      )}
      {here && <span className="nx-ov nx-ovl">{here}</span>}
      {withWho && <span className="nx-ov nx-ovr">{withWho}</span>}
    </span>
  );
}));

/** Would it be lost on the dark ground? Asked of the picture itself, not of its mean. */
export function useNeedsLight(p: PartPreview | null, dark: boolean): boolean {
  const dim = useDimPicture(p?.url, dark && p?.kind === "cutout");
  return dark && !!p && (dim || needsLightBacking(p));
}

export function useIsDark(): boolean {
  return useSyncExternalStore((cb) => subscribeTheme(() => cb()), () => currentTheme() === "dark", () => true);
}

/**
 * A vault file's picture. Local copy: its path and the LOCAL sha. An old
 * version: `path={null}` and that version's sha (only if this computer has seen
 * it). Never pass the server's latest sha with an edited local copy.
 */
export const PartPicture = memo(function PartPicture({ path, sha, name, size = "thumb", enabled, remote, ...p }: Omit<PictureProps, "src" | "kind" | "light" | "natural" | "name"> & {
  path: string | null | undefined;
  sha: string | null | undefined;
  name: string;
  size?: "thumb" | "full";
  enabled?: boolean;
  /** May ask the server for a version that was never on this computer. */
  remote?: boolean;
}) {
  const s = usePartPreview(path, sha, { size, name, enabled, remote });
  const dark = useIsDark();
  const v = s.status === "ready" ? s.preview : null;
  const light = useNeedsLight(v, dark);
  return <Picture {...p} name={name} src={v?.url} kind={v?.kind} light={light} natural={v ? { width: v.width, height: v.height } : null} />;
});

/** Middle of a caption: up to two lines, the extension whole. */
export function useFits<T extends HTMLElement>(text: string): [React.RefObject<T>, boolean] {
  const ref = useRef<T>(null);
  const [fits, setFits] = useState(true);
  useLayoutEffect(() => {
    const el = ref.current;
    if (el) setFits(el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1);
  }, [text]);
  return [ref, fits];
}
