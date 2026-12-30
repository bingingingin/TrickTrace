import { SYMBOL, type Card } from "../core/types";
import { suit } from "../core/cards";

export const fmt = (c: Card) => SYMBOL[suit(c)] + c.slice(1).replace("T", "10");
