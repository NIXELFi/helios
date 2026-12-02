import { Suspense, forwardRef, lazy, type ReactNode } from "react";
import { Mark, PartPicture, cx, longDate, useIsDark } from "../kit";
import type { TodayFile } from "./model/files";
import carLight from "../art/car-light.webp";
import carDark from "../art/car-dark.webp";

/** The team's kind of car, drawn. It stands for nothing in the vault, so it carries no name of a file. */
export function CarPicture() {
  const dark = useIsDark();
  return <img src={dark ? carDark : carLight} alt="Drawing of a Formula SAE car" draggable={false} decoding="async" />;
}

export function FilePicture({ file, size }: { file: TodayFile; size: "thumb" | "full" }) {
  return <PartPicture path={file.local?.path ?? null} sha={file.local?.sha ?? file.latestSha} name={file.name} size={size} />;
}

// The turning model is a big piece of code. The still picture stands until it is there.
const PartView = lazy(() => import("../part3d").then((m) => ({ default: m.PartView })));

/** The thing itself: its picture at once, then the model, which turns under the hand. Off screen it rests. */
export function FileStage({ file, live }: { file: TodayFile; live: boolean }) {
  const still = <FilePicture file={file} size="full" />;
  return (
    <Suspense fallback={still}>
      <PartView path={file.local?.path ?? null} sha={file.local?.sha ?? file.latestSha} name={file.name} live={live} wheel="focus" turnButton spin={/\.sldasm$/i.test(file.name)} />
    </Suspense>
  );
}

export interface HeroProps {
  now: Date;
  picture: ReactNode;
  /** The drawn car fills its box and needs more room than a part. */
  car?: boolean;
  title: ReactNode;
  gold?: boolean;
  fact?: ReactNode;
  mark?: ReactNode;
  danger?: boolean;
  actions?: ReactNode;
  why?: string | null;
  onContextMenu?: (e: React.MouseEvent) => void;
  /** In place of the bare date: the date with what is under it. */
  head?: ReactNode;
}

export const Hero = forwardRef<HTMLDivElement, HeroProps>(function Hero({ now, picture, car, title, gold, fact, mark, danger, actions, why, onContextMenu, head }, pic) {
  return (
    <section className="nx-stage nx-onstage nx-td-stage" aria-label="What you left open" data-pane tabIndex={-1} onContextMenu={onContextMenu}>
      <div ref={pic} className={cx("nx-td-img", car && "nx-td-car")}>{picture}</div>
      {head ?? <h1 className="nx-h-big nx-td-date">{longDate(now)}</h1>}
      <div className="nx-td-lines">
        <div className="nx-td-name">
          {title && <h2 className="nx-h-obj nx-seltext">{title}{gold && <span className="nx-td-mark"> <Mark name="gold" /></span>}</h2>}
        </div>
        {fact && (
          <p className={cx("nx-td-fact", danger && "nx-danger nx-b5")}>
            {mark}
            <span className="nx-seltext">{fact}</span>
          </p>
        )}
        {actions && <div className="nx-td-acts">{actions}</div>}
        {why && <p className="nx-td-why">{why}</p>}
      </div>
    </section>
  );
});
