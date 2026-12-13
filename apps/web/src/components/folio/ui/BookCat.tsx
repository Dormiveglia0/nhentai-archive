import { Pause, Play } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { usePrefersReducedMotion } from "../../../lib/motion";
import "./BookCat.css";

export function BookCat() {
  const dots = useId();
  const scene = useRef<HTMLDivElement>(null);
  const reduced = usePrefersReducedMotion();
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => {
      entry.target.classList.toggle("offstage", !entry.isIntersecting);
    });
    if (scene.current) observer.observe(scene.current);
    return () => observer.disconnect();
  }, []);
  return (
    <div ref={scene} className={paused ? "book-cat paused" : "book-cat"}>
      <svg viewBox="0 0 660 420" fill="none" stroke="#56362d" strokeWidth="3" strokeLinejoin="round" strokeLinecap="round" aria-hidden="true">
        <defs><pattern id={dots} width="7" height="7" patternUnits="userSpaceOnUse">
          <circle cx="2" cy="2" r="1.25" fill="#bc5d32" stroke="none"/>
        </pattern></defs>
        <g stroke="none">
          <circle cx="337" cy="203" r="179" fill="#ffc37e" opacity=".38"/>
          <circle cx="378" cy="211" r="165" fill={`url(#${dots})`} opacity=".35"/>
          <ellipse cx="325" cy="365" rx="280" ry="16" fill="#b47648" opacity=".18"/>
        </g>
        <g stroke="#ad5030">
          <path fill="#ffe1a4" d="M100 153q2 22 16 24-14 1-16 23-3-22-17-23 14-2 17-24ZM529 69q2 15 14 18-12 2-14 19-2-17-14-19 12-3 14-18Z"/>
          <path d="M563 112v13m-6-7h12M140 219v14m-7-7h14"/>
        </g>
        {/* Clothbound volumes, stitched spines and a ribbon bookmark */}
        {["#729c92","#f5ba59","#da5235"].map((fill,i) => (
          <g key={fill} transform={`translate(${[159,185,146][i]} ${313-i*48})`}>
            <path d="M19 0H344V51H19Q0 51 0 25T19 0Z" fill={fill}/>
            <path d="M91 7H341Q334 26 341 44H91Q78 26 91 7Z" fill="#fff7dd"/>
            <path d="M96 16H246M156 23H335M103 34H195M287 36H337" stroke="#d5b089" strokeWidth="2"/>
            <path d="M22 2V49M64 2V49" stroke="#fff0c9" strokeWidth="5"/>
            <path d="M43 16l7 10-7 9-7-9Z" fill="#fff4d9" stroke="none"/>
          </g>
        ))}
        <path d="M326 290h28l-5 66-14-13-15 11Z" fill="#d84326"/>
        <path d="M381 204Q535 193 516 285Q504 357 552 320" strokeWidth="35" className="cat-tail"/>
        <path d="M381 204Q535 193 516 285Q504 357 552 320" stroke="#ed8b40" strokeWidth="29" className="cat-tail"/>
        <path d="M381 204Q535 193 516 285Q504 357 552 320" stroke="#aa512c" strokeWidth="29" strokeDasharray="1 150 1 50 1 50" className="cat-tail"/>
        <g className="cat-breath">
          <path d="M234 214C246 77 425 52 470 158Q494 217 438 217Z" fill="#f59f50"/>
          <path d="M301 121q10 28 44 42-17-28-14-55m14-5q4 27 36 41-13-21-9-43m14 2q0 20 21 27l-1-23" fill="#b85b34" stroke="none"/>
          <path d="M321 216Q358 167 407 180Q451 188 449 216" fill="#ffedce" stroke="none"/>
          <path d="M432 215q-39 0-40-32t41-35"/>
        </g>
        <path d="M270 196Q350 173 336 231C328 263 289 252 294 226L267 223" fill="#fff5df"/>
        <path d="M302 245l1-9m10 13 1-10"/>
        <path d="M151 172L148 106Q151 95 199 129Q224 122 251 129L296 103Q305 105 297 174C319 235 155 239 147 199Q144 186 151 172Z" fill="#fff5df"/>
        <path d="M152 151l-2-44q3-8 49 24 26-6 52 0l44-26q7 1 0 69-40 33-73-18-25 44-72 26Z" stroke="none" fill="#f59f50"/>
        <path d="M159 123l4 33 19-17ZM288 121l-5 32-17-14Z" fill="#ed8065" stroke="none"/>
        <path d="M211 130l5 15 5-17 6 17 7-16" fill="#b85b34" stroke="none"/>
        <path d="M178 180q10 11 22 0m44 0q11 11 22 0m-50 15q6 6 9-2 3 8 9 2"/>
        <path d="M219 188h12l-6 6Z" stroke="none" fill="#974c40"/>
        <path d="M166 191l-38-6m40 14-34 5m147-13 36-8m-35 15 29 4" strokeWidth="2"/>
        <path d="M170 211q-24 3-22 23c2 21 40 19 47 2q5-13-2-17" fill="#fff5df"/>
        <path d="M158 245l3-10m8 12 2-10"/>
        <g className="cat-dream" stroke="#b84828" strokeWidth="4">
          <path d="M137 96l12-5-8 17 13-5M102 66l20-7-11 29 21-7"/>
        </g>
        <path d="M76 298q-39-24-38 8t48 27" strokeWidth="14"/>
        <path d="M76 298q-39-24-38 8t48 27" stroke="#f4b654" strokeWidth="8"/>
        <path d="M67 286h76l-6 65q-2 19-59 9Z" fill="#ffca6e"/>
        <ellipse cx="105" cy="286" rx="38" ry="7" fill="#92513a"/>
        <path d="M94 318q4-11 12-2 11-10 12 1 0 6-12 14-13-8-12-13Z" fill="#c44a2d" stroke="none"/>
        <g stroke="#c48353" strokeWidth="4">
          <path className="tea-steam" d="M94 266c-18-22 15-27 1-47"/>
          <path className="tea-steam" d="M113 267c-13-16 11-24 3-36"/>
        </g>
      </svg>
      {!reduced && <button type="button" aria-label={paused ? "播放场景动画" : "暂停场景动画"} onClick={() => setPaused(!paused)}>
        {paused ? <Play size={14} /> : <Pause size={14} />}
      </button>}
    </div>
  );
}
