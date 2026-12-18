import {translate} from './text';
import {labels} from './en';

// Localize only visible text. Raw values, chart series keys, callbacks and saved
// JSON never pass through the dictionary. This is scoped to the original dashboard.
function content(x:unknown):unknown {
  return typeof x==='string' ? translate(x) : Array.isArray(x) ? x.map(content) : x;
}
export function presentation(raw:unknown) {
  const props=raw as Record<string,unknown> | null;
  if (!props || typeof document==="undefined" || document.documentElement.lang!=='en') return props;
  const copy={...props};
  for (const k of ['children','title','aria-label','placeholder','label','name','subtitle','tooltip','unit']) {
    if (Object.hasOwn(copy,k)) copy[k]=content(copy[k]);
  }
  if (typeof copy.value==='string' && props['aria-label']==='项目名称' && Object.hasOwn(labels,copy.value)) copy.value=labels[copy.value];
  return copy;
}
