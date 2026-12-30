import { useEffect, useState } from "react";
import type { Board } from "../core/types";
import { validate } from "../core/cards";
import { canCalculateTable, getTable, tableKey, type TableResult } from "../engine/table-client";

export function useTable(board: Board) {
  const [table, setTable] = useState<TableResult | null>(null);
  const [tableError, setTableError] = useState("");
  const boardTableKey = tableKey(board);
  useEffect(() => {
    let active = true;
    setTable(null);
    setTableError("");
    if (canCalculateTable(board) && !validate(board.position).length)
      getTable(board)
        .then((result) => {
          if (active) setTable(result);
        })
        .catch((e) => {
          if (active) setTableError(e.message);
        });
    return () => {
      active = false;
    };
  }, [boardTableKey]);
  return { table, tableError };
}
