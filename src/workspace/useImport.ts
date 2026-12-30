import { useEffect, useRef, useState } from "react";
import { boardName, nextBoardNumber } from "../core/board-number";
import { importBoards } from "../core/formats";
import { readProject, type Stored } from "../core/project";
import type { Board } from "../core/types";
import { cancelRecognition, disposeRecognition, recognize, type Recognition } from "../vision/recognize";

type Props = {
  boardId: string;
  boards: Board[];
  editing: Board | null;
  setEditing: (board: Board | null) => void;
  setStore: (store: Stored) => void;
  addBoards: (boards: Board[]) => void;
  setError: (error: string) => void;
  stop: () => void;
};

// Import has its own generation: a solver completing in the background must
// never dismiss an upload, and a superseded decode must never open the editor.
export function useImport({ boardId, boards, editing, setEditing, setStore, addBoards, setError, stop }: Props) {
  const generation = useRef(0);
  const [image, setImage] = useState<{ url: string; result: Recognition } | null>(null);
  const [importing, setImporting] = useState<number | null>(null);
  function cancelImport() {
    generation.current++;
    cancelRecognition();
    setImporting(null);
  }
  useEffect(() => {
    cancelImport();
  }, [boardId]);
  useEffect(
    () => () => {
      generation.current++;
      disposeRecognition();
    },
    [],
  );
  useEffect(() => {
    if (image && image.result.board.id !== editing?.id) setImage(null);
  }, [image, editing]);
  useEffect(
    () => () => {
      if (image) URL.revokeObjectURL(image.url);
    },
    [image],
  );

  async function fileInput(file: File) {
    cancelImport();
    const id = generation.current;
    setError("");
    stop();
    try {
      if (file.type.startsWith("image/")) {
        setImporting(0);
        const result = await recognize(file, (n) => {
          if (id === generation.current) setImporting(n);
        });
        if (id !== generation.current) return;
        // A local sequence number is not evidence about the dealer or vulnerability.
        if (result.board.number === undefined) {
          result.board.number = nextBoardNumber(boards);
          result.board.name = boardName(result.board.number);
        }
        setImage({ result, url: URL.createObjectURL(file) });
        setEditing(result.board);
      } else {
        const bytes = await file.arrayBuffer();
        if (id !== generation.current) return;
        const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
        if (file.name.toLowerCase().endsWith(".json")) {
          const value = JSON.parse(text);
          const project = readProject(value);
          if (value.sessions) setStore(project);
          else addBoards(project.boards);
        } else {
          addBoards(importBoards(text, file.name));
        }
        setEditing(null);
      }
    } catch (error) {
      if (id === generation.current) setError((error as Error).message);
    } finally {
      if (id === generation.current) setImporting(null);
    }
  }
  useEffect(() => {
    function paste(event: ClipboardEvent) {
      const file = event.clipboardData?.files[0];
      if (!file) return;
      event.preventDefault();
      void fileInput(file);
    }
    window.addEventListener("paste", paste);
    return () => window.removeEventListener("paste", paste);
  }, [boardId, boards]);
  return { fileInput, cancelImport, importing, image };
}
