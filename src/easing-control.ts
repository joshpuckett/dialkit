import type { EasingConfig } from './store/DialStore';
import { easingGuideEnd, easingHandleFromKey, fitEasingGraph, moveEasingHandle, normalizeEase, type BezierPoints, type GraphPoint } from './easing-geometry';
import { startPointerGesture, type StopGesture } from './pointer-gesture';

export interface EasingVisualizationProps {
  easing: EasingConfig;
  /** Enables pointer and keyboard editing of the two control points. */
  onChange?: (ease: BezierPoints) => void;
}

let nextId = 0;

/** One interaction and fitting implementation for React, Solid, Vue, and Svelte. */
export function mountEasingVisualization(host: HTMLElement, initial: EasingVisualizationProps) {
  let props = initial;
  let value = normalizeEase(props.easing.ease);
  let width = 256;
  let height = 180;
  let drag: { handle: 0 | 1; x: number; y: number; scale: GraphPoint; ratioX: number; ratioY: number; value: BezierPoints } | undefined;
  let stopGesture: StopGesture | null = null;
  // What was last drawn, so an update that changes nothing writes nothing.
  let drawn = '';
  const root = document.createElement('div');
  root.className = 'dialkit-easing-viz';
  root.setAttribute('aria-label', 'Bézier easing curve');
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('aria-hidden', 'true');
  const shape = <K extends keyof SVGElementTagNameMap>(tag: K, className: string) => {
    const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
    node.setAttribute('class', className);
    svg.append(node);
    return node;
  };
  const reference = shape('line', 'dialkit-easing-reference');
  const tangents = [shape('line', 'dialkit-easing-tangent'), shape('line', 'dialkit-easing-tangent')];
  const path = shape('path', 'dialkit-easing-curve');
  const endpoints = [shape('circle', 'dialkit-easing-endpoint'), shape('circle', 'dialkit-easing-endpoint')];
  const help = document.createElement('span');
  help.className = 'dialkit-easing-instructions';
  help.id = `dialkit-easing-help-${++nextId}`;
  help.textContent = 'Drag to adjust X from 0 to 1 and Y from -1 to 2. Arrow keys adjust by 0.01. Shift adjusts by 0.1. Escape cancels a drag.';
  root.append(svg, help);
  const handles = ([0, 1] as const).map(handle => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'dialkit-easing-handle';
    button.setAttribute('aria-describedby', help.id);
    button.addEventListener('pointerdown', event => {
      if (!props.onChange || event.button !== 0 || drag) return;
      event.preventDefault();
      event.stopPropagation();
      button.focus({ preventScroll: true });
      measure();
      const bounds = root.getBoundingClientRect();
      if (!bounds.width || !bounds.height) return;
      const started = { handle, x: event.clientX, y: event.clientY, scale: fitEasingGraph(value, width, height).scale, ratioX: width / bounds.width, ratioY: height / bounds.height, value: [...value] as BezierPoints };
      // Escape and a cancelled pointer put the starting curve back.
      drag = started;
      stopGesture = startPointerGesture(event, button, {
        move,
        end(cancelled, last) {
          if (cancelled) commit(started.value);
          else if (last) move(last);
          drag = undefined;
          stopGesture = null;
          delete button.dataset.dragging;
        },
      });
      if (stopGesture) button.dataset.dragging = 'true';
      else drag = undefined;
    });
    // Capture taken away mid-drag: keep what was reached.
    button.addEventListener('lostpointercapture', () => { if (drag?.handle === handle) endDrag(); });
    button.addEventListener('keydown', event => {
      if (!props.onChange || event.altKey || event.metaKey || event.ctrlKey) return;
      const next = easingHandleFromKey(value, handle, event.key, event.shiftKey);
      if (next) {
        event.preventDefault();
        event.stopPropagation();
        endDrag();
        commit(next);
      }
    });
    root.append(button);
    return button;
  });
  host.append(root);

  function line(node: SVGLineElement, a: GraphPoint, b: GraphPoint) {
    node.setAttribute('x1', String(a.x)); node.setAttribute('y1', String(a.y));
    node.setAttribute('x2', String(b.x)); node.setAttribute('y2', String(b.y));
  }

  function render() {
    const key = `${value.join(',')}|${width}x${height}|${props.onChange ? 1 : 0}`;
    if (key === drawn) return;
    drawn = key;
    const graph = fitEasingGraph(value, width, height);
    svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
    line(reference, graph.start, graph.end);
    [graph.start, graph.end].forEach((point, index) => {
      line(tangents[index], point, easingGuideEnd(point, graph.handles[index]));
      endpoints[index].setAttribute('cx', String(point.x));
      endpoints[index].setAttribute('cy', String(point.y));
      endpoints[index].setAttribute('r', '2.5');
      const button = handles[index];
      button.style.left = `${graph.handles[index].x / width * 100}%`;
      button.style.top = `${graph.handles[index].y / height * 100}%`;
      button.disabled = !props.onChange;
      button.setAttribute('aria-label', `Bézier handle ${index + 1}: X ${value[index * 2]}, Y ${value[index * 2 + 1]}`);
    });
    root.setAttribute('role', props.onChange ? 'group' : 'img');
    const { start, end, handles: [a, b] } = graph;
    path.setAttribute('d', `M ${start.x} ${start.y} C ${a.x} ${a.y}, ${b.x} ${b.y}, ${end.x} ${end.y}`);
  }

  function measure() {
    width = root.clientWidth || width;
    height = root.clientHeight || height;
    render();
  }

  function commit(next: BezierPoints) {
    if (next.every((part, index) => part === value[index])) return;
    value = next;
    render();
    props.onChange?.([...value]);
  }

  function move(event: PointerEvent) {
    if (!drag) return;
    commit(moveEasingHandle(drag.value, drag.handle, (event.clientX - drag.x) * drag.ratioX, (event.clientY - drag.y) * drag.ratioY, drag.scale));
  }

  /** Ends a drag where it is, without the release point or a revert. */
  function endDrag() {
    stopGesture?.(false);
  }

  const observer = new ResizeObserver(measure);
  observer.observe(root);
  measure();
  return {
    update(next: EasingVisualizationProps) {
      const incoming = normalizeEase(next.easing.ease);
      // An external preset/edit replaces an active gesture instead of being overwritten by it.
      if (!next.onChange || incoming.some((part, index) => part !== value[index])) endDrag();
      props = next;
      value = incoming;
      render();
    },
    destroy() { endDrag(); observer.disconnect(); root.remove(); },
  };
}
