import { ArrowUpRight, FolderPlus, Upload } from "lucide-react";
import { BookCat } from "./BookCat";
import "./StartCollection.css";

export function StartCollection({ onUpload }: { onUpload?: () => void }) {
  return (
    <section className="start-collection">
      <BookCat />
      <div className="collection-copy">
        <div className="edition-line">NH Archive <i /> {onUpload ? "Collection" : "Reading Room"}</div>
        <h1>{onUpload ? "我的书架" : "开始阅读"}<em>。</em></h1>
        <p>添加本地漫画目录，或从发现页收藏作品。<br />阅读进度会自动保存在这里。</p>
        <nav aria-label="添加作品">
          {onUpload && <button type="button" onClick={onUpload}><Upload size={16} />上传文件</button>}
          <a href="#files"><FolderPlus size={17} />添加媒体库</a>
          <a href="#discover">发现作品<ArrowUpRight size={16} /></a>
        </nav>
      </div>
    </section>
  );
}
