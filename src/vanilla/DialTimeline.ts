// The timeline dock lives in ./timeline: dock (shell), section (one timeline),
// clip (bars), popover (clip editor), motion, and model (the DOM-free maths).
export { createDialTimelineRoot, DialTimeline } from './timeline/dock';
export type { DialTimelineHandle, DialTimelineOptions, DialTimelineProps } from './timeline/dock';
export { mountTimelineToggleButton } from './timeline/toggle';
