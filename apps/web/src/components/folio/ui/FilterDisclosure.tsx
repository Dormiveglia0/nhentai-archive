import { ChevronDown, SlidersHorizontal } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import "./FilterDisclosure.css";

const compactQuery = "(max-width: 700px)";

export function FilterDisclosure({ active, children }: { active: boolean; children: ReactNode }) {
  const [expanded, setExpanded] = useState(() => !window.matchMedia(compactQuery).matches);

  useEffect(() => {
    const compact = window.matchMedia(compactQuery);
    const change = () => setExpanded(!compact.matches);
    compact.addEventListener("change", change);
    return () => compact.removeEventListener("change", change);
  }, []);

  return (
    <details className="folio-filter-disclosure" open={expanded} onToggle={event => setExpanded(event.currentTarget.open)}>
      <summary>
        <SlidersHorizontal size={16} />
        筛选与排序
        {active && <span>已筛选</span>}
        <ChevronDown size={16} />
      </summary>
      {children}
    </details>
  );
}
