import { useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { mountFolder } from '../vanilla';
import { CONTENTS, useIsomorphicLayoutEffect } from './island';

interface FolderProps {
  title: string;
  children: ReactNode;
  defaultOpen?: boolean;
  open?: boolean;
  isRoot?: boolean;
  inline?: boolean;
  onOpenChange?: (isOpen: boolean) => void;
  toolbar?: ReactNode;
  /** @deprecated Ignored: a root folder sizes itself to its content. */
  panelHeightOffset?: number;
}

/**
 * The plain folder, with the React children and toolbar portalled into it.
 * A group or section is the element rendered here, so folders side by side are
 * siblings and share dividers; the root panel sits inside it.
 */
export function Folder({ title, children, open, defaultOpen = true, isRoot = false, inline = false, onOpenChange, toolbar }: FolderProps) {
  const isSection = !isRoot && !!toolbar;
  const props = { title, open, defaultOpen, isRoot, isSection, inline, onOpenChange };
  const host = useRef<HTMLDivElement>(null);
  const mounted = useRef<ReturnType<typeof mountFolder> | null>(null);
  const [folder, setFolder] = useState(mounted.current);

  // A plain folder is a root, a section or a group for life. When that changes,
  // a new folder takes over the body, so the children keep their DOM and state.
  useIsomorphicLayoutEffect(() => {
    const body = mounted.current?.body;
    mounted.current?.destroy();
    mounted.current = mountFolder(host.current!, props, { host: true, body });
    setFolder(mounted.current);
  }, [isRoot, isSection, inline]);
  useIsomorphicLayoutEffect(() => {
    mounted.current?.update(props);
  });
  useIsomorphicLayoutEffect(() => () => {
    mounted.current?.destroy();
    mounted.current = null;
  }, []);

  return (
    <div key={isRoot ? 'root' : 'folder'} ref={host} style={isRoot ? CONTENTS : undefined}>
      {folder && createPortal(children, folder.body)}
      {folder && toolbar ? createPortal(toolbar, folder.toolbar) : null}
    </div>
  );
}
