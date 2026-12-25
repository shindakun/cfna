import { FILE_EXTENSION, FILE_TYPE, chooseCarrier, encodeFile } from '../proto/index';
import { SAVE_EXTENSION } from '../store/store';
import type { ShareItem, SharingService } from '../ui/services';

/** Puts messages on the clipboard, in the share sheet or in a file. */

export interface SharingPorts {
  /** The address of the app, with no fragment. */
  readonly base: string;
  readonly budget: () => number;
  readonly navigator: Navigator;
  readonly document: Document;
}

/** A file name that each system accepts. */
export function safeName(name: string): string {
  const safe = name
    .normalize('NFKD')
    .replace(/[^A-Za-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return safe === '' ? 'cfna' : safe;
}

export function makeSharing(ports: SharingPorts): SharingService {
  const { navigator, document } = ports;

  function shareData(item: ShareItem, message: Uint8Array, name: string): ShareData {
    if (item.kind === 'link') return { text: item.link };
    const parts = [new Uint8Array(encodeFile(message))];
    return { files: [new File(parts, safeName(name) + FILE_EXTENSION, { type: FILE_TYPE })] };
  }

  function download(bytes: Uint8Array, fileName: string): void {
    const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: FILE_TYPE }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = fileName;
    anchor.click();
    // The browser reads the address after the click. A short wait keeps it valid.
    setTimeout(() => {
      URL.revokeObjectURL(url);
    }, 60_000);
  }

  return {
    carrier: (message) => chooseCarrier(ports.base, message, ports.budget()),
    canShare(item, message, name) {
      // Some browsers have no share sheet. The DOM types say that each one has it.
      const { share, canShare } = navigator as Partial<Navigator>;
      if (!share || !canShare) return false;
      return navigator.canShare(shareData(item, message, name));
    },
    async share(item, message, name) {
      try {
        await navigator.share(shareData(item, message, name));
        return true;
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') return false;
        throw error;
      }
    },
    copy: (text) => navigator.clipboard.writeText(text),
    downloadMessage(message, name) {
      download(encodeFile(message), safeName(name) + FILE_EXTENSION);
    },
    downloadSave(save, name) {
      download(save, safeName(name) + SAVE_EXTENSION);
    },
  };
}
