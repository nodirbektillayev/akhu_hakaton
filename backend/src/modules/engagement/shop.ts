import type { AppContext } from "../../context.ts";
import { coinBalance, spendCoins } from "../../lib/coins.ts";
import { HttpError, notFound } from "../../lib/errors.ts";
import { atomic } from "./atomic.ts";
import { STREAK_FREEZE_ID, STREAK_FREEZE_MAX, ownedQuantity, recentFreezeUses } from "./streak-freeze.ts";

/*
 * Coin shop. Purchases run in one transaction: replay check (client nonce) -> ownership
 * limits -> spendCoins (conditional, never below zero) -> purchase row + inventory.
 * UNIQUE (user_id, nonce) turns a double-click / retry into a replay of the first result.
 */

export type ShopItemKind = "streak_freeze" | "frame";

export interface ShopItemDef {
  id: string;
  kind: ShopItemKind;
  name: string;
  description: string;
  price: number;
  /** Max held at once (consumables) or 1 (cosmetics). */
  maxOwned: number;
}

export const SHOP_ITEMS: readonly ShopItemDef[] = [
  {
    id: STREAK_FREEZE_ID,
    kind: "streak_freeze",
    name: "Streak muzlatgich",
    description: "Bir kun o'tkazib yuborsangiz, streak avtomatik saqlanib qoladi",
    price: 50,
    maxOwned: STREAK_FREEZE_MAX,
  },
  { id: "frame_sky", kind: "frame", name: "Osmon ramkasi", description: "Tiniq ko'k halqa", price: 30, maxOwned: 1 },
  { id: "frame_emerald", kind: "frame", name: "Zumrad ramkasi", description: "Yashil gradient halqa", price: 60, maxOwned: 1 },
  { id: "frame_sunset", kind: "frame", name: "Shafaq ramkasi", description: "Qizg'ish-to'q sariq gradient", price: 90, maxOwned: 1 },
  { id: "frame_gold", kind: "frame", name: "Oltin toj", description: "Yaltiroq oltin halqa — eng nufuzlisi", price: 120, maxOwned: 1 },
];

const ITEM_BY_ID = new Map(SHOP_ITEMS.map((i) => [i.id, i]));
export const FRAME_IDS: readonly string[] = SHOP_ITEMS.filter((i) => i.kind === "frame").map((i) => i.id);

export interface ShopItemDto extends ShopItemDef {
  owned: number;
  equipped: boolean;
  /** Why it cannot be bought now; null when it can. */
  blockedReason: "max_owned" | "owned" | "insufficient_coins" | null;
}

export interface ShopState {
  balance: number;
  /** Lifetime earned coins (rank); spending does not lower it. */
  lifetimeCoins: number;
  equippedFrame: string | null;
  items: ShopItemDto[];
  streakFreeze: { owned: number; max: number; recentUses: string[] };
}

/** The user's equipped avatar frame, validated against the catalog (null if none). */
export function equippedFrame(ctx: AppContext, userId: number): string | null {
  const row = ctx.db.prepare("SELECT equipped_frame FROM users WHERE id = ?").get(userId) as
    | { equipped_frame: string | null }
    | undefined;
  const frame = row?.equipped_frame ?? null;
  return frame && FRAME_IDS.includes(frame) ? frame : null;
}

export function shopState(ctx: AppContext, userId: number): ShopState {
  const balance = coinBalance(ctx.db, userId);
  const lifetime = ctx.db.prepare("SELECT coins FROM users WHERE id = ?").get(userId) as { coins: number } | undefined;
  const frame = equippedFrame(ctx, userId);
  const items = SHOP_ITEMS.map((item): ShopItemDto => {
    const owned = ownedQuantity(ctx, userId, item.id);
    let blockedReason: ShopItemDto["blockedReason"] = null;
    if (owned >= item.maxOwned) blockedReason = item.kind === "frame" ? "owned" : "max_owned";
    else if (balance < item.price) blockedReason = "insufficient_coins";
    return { ...item, owned, equipped: item.kind === "frame" && frame === item.id, blockedReason };
  });
  return {
    balance,
    lifetimeCoins: lifetime?.coins ?? 0,
    equippedFrame: frame,
    items,
    streakFreeze: {
      owned: ownedQuantity(ctx, userId, STREAK_FREEZE_ID),
      max: STREAK_FREEZE_MAX,
      recentUses: recentFreezeUses(ctx, userId),
    },
  };
}

export interface BuyResult {
  purchase: { id: number; itemId: string; price: number; createdAt: string };
  /** true when this nonce was already used: nothing was charged again. */
  replayed: boolean;
  shop: ShopState;
}

export function buyItem(ctx: AppContext, userId: number, itemId: string, nonce: string): BuyResult {
  return atomic(ctx.db, () => {
    const db = ctx.db;
    const previous = db
      .prepare("SELECT id, item_id, price, created_at FROM shop_purchases WHERE user_id = ? AND nonce = ?")
      .get(userId, nonce) as { id: number; item_id: string; price: number; created_at: string } | undefined;
    if (previous) {
      if (previous.item_id !== itemId) {
        throw new HttpError(409, "NONCE_REUSED", "Bu so'rov identifikatori boshqa xarid uchun ishlatilgan");
      }
      return {
        purchase: { id: previous.id, itemId: previous.item_id, price: previous.price, createdAt: previous.created_at },
        replayed: true,
        shop: shopState(ctx, userId),
      };
    }

    const item = ITEM_BY_ID.get(itemId);
    if (!item) throw notFound("Mahsulot topilmadi");
    const owned = ownedQuantity(ctx, userId, item.id);
    if (owned >= item.maxOwned) {
      if (item.kind === "frame") throw new HttpError(409, "ALREADY_OWNED", "Bu ramka sizda allaqachon bor");
      throw new HttpError(409, "MAX_OWNED", `Ko'pi bilan ${item.maxOwned} ta saqlash mumkin`);
    }
    const now = ctx.now();
    if (!spendCoins(db, userId, item.price, "shop_purchase", now)) {
      throw new HttpError(409, "INSUFFICIENT_COINS", "Coin yetarli emas", {
        price: item.price,
        balance: coinBalance(db, userId),
      });
    }
    const nowIso = now.toISOString();
    const res = db
      .prepare("INSERT INTO shop_purchases (user_id, item_id, price, nonce, created_at) VALUES (?, ?, ?, ?, ?)")
      .run(userId, item.id, item.price, nonce, nowIso);
    db.prepare(
      `INSERT INTO user_items (user_id, item_id, quantity, acquired_at) VALUES (?, ?, 1, ?)
       ON CONFLICT (user_id, item_id) DO UPDATE SET quantity = quantity + 1, acquired_at = excluded.acquired_at`,
    ).run(userId, item.id, nowIso);
    return {
      purchase: { id: Number(res.lastInsertRowid), itemId: item.id, price: item.price, createdAt: nowIso },
      replayed: false,
      shop: shopState(ctx, userId),
    };
  });
}

/** Equip an owned frame, or take it off with null. */
export function equipFrame(ctx: AppContext, userId: number, itemId: string | null): ShopState {
  if (itemId !== null) {
    const item = ITEM_BY_ID.get(itemId);
    if (!item || item.kind !== "frame") throw new HttpError(400, "NOT_A_FRAME", "Faqat ramkani taqish mumkin");
    if (ownedQuantity(ctx, userId, itemId) < 1) throw new HttpError(409, "NOT_OWNED", "Avval ramkani sotib oling");
  }
  ctx.db.prepare("UPDATE users SET equipped_frame = ? WHERE id = ?").run(itemId, userId);
  return shopState(ctx, userId);
}

export interface Cosmetics {
  equippedFrame: string | null;
  ownedFrames: string[];
  streakFreezes: number;
}

export function myCosmetics(ctx: AppContext, userId: number): Cosmetics {
  const owned = ctx.db
    .prepare("SELECT item_id FROM user_items WHERE user_id = ? AND quantity > 0")
    .all(userId) as Array<{ item_id: string }>;
  return {
    equippedFrame: equippedFrame(ctx, userId),
    ownedFrames: owned.map((r) => r.item_id).filter((id) => FRAME_IDS.includes(id)),
    streakFreezes: ownedQuantity(ctx, userId, STREAK_FREEZE_ID),
  };
}
