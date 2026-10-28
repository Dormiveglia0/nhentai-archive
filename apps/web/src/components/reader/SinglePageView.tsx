import { ReaderImage } from "./ReaderImage";
import { clickZoneDelta, type Direction, type Fit, type ReaderPageItem } from "./readerHelpers";

type SinglePageViewProps = {
  page: ReaderPageItem | null;
  secondPage?: ReaderPageItem;
  fit: Fit;
  zoom: number;
  direction: Direction;
  onFlip: (delta: number) => void;
  onToggleChrome: () => void;
  onRetry: () => Promise<boolean>;
  emptyHint: string;
};

export function SinglePageView({ page, secondPage, fit, zoom, direction, onFlip, onToggleChrome, onRetry, emptyHint }: SinglePageViewProps) {
  if (!page) {
    return <p className="reader-empty">{emptyHint}</p>;
  }
  const artwork = (secondPage ? [page, secondPage] : [page]).map(page => <ReaderImage
    key={page.key}
    className={`reader-single-img fit-${fit}`}
    style={secondPage ? undefined : { transform: `scale(${zoom})` }}
    src={page.src}
    alternateSrc={page.alternateSrc}
    pageIndex={page.pageIndex}
    width={page.width}
    height={page.height}
    alt={`第 ${page.pageIndex} 页`}
    onRetry={onRetry}
  />);
  return (
    <div className={`reader-single${secondPage ? ` is-spread direction-${direction}` : ""}`}>
      <button
        type="button"
        className="reader-zone reader-zone-left"
        aria-label="左侧点击区"
        onClick={() => onFlip(clickZoneDelta("left", direction))}
      />
      <button
        type="button"
        className="reader-zone reader-zone-right"
        aria-label="右侧点击区"
        onClick={() => onFlip(clickZoneDelta("right", direction))}
      />
      <button
        type="button"
        className="reader-zone reader-zone-center"
        aria-label="显示或隐藏阅读控件"
        onClick={onToggleChrome}
      />
      {secondPage ? <div className="reader-spread-pages" style={{ transform: `scale(${zoom})` }}>{artwork}</div> : artwork}
    </div>
  );
}
