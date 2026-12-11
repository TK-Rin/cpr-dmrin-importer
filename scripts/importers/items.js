// Item import. Based on the Cyberpunk RED Importer by Aaron Olkin (MIT, see LICENSE).
// Changed for DM Rin: items are matched against the system's own Item compendiums
// (core, Black Chrome, DLC) and world items, so Quick Insert is not needed.
import {
    ARMOR_TYPES, GEAR_TYPES, PROGRAM_TYPES, WEAPON_TYPES, WEAPON_QUALITY, AMMO_TYPES,
    CYBERWARE_TYPES, CLOTHING_TYPES, extractItemName, normalizeItemName,
    normalizeAmmunitionQualifier, removeBrand
} from "./item-names.js";

// cyberpunkred.com list name -> importer item kind (used by the name helpers)
const ITEMS_KEYS_V2 = {
    clothing: "clothing",
    armor: "armor",
    gear: "gear",
    programs: "program",
    weapons: "weapon",
    ammunition: "ammunition",
    cyberware: "cyberware",
    vehicles: "vehicle",
};

// importer item kind -> DM Rin Item type
const FOUNDRY_ITEM_TYPES = {
    clothing: "clothing",
    armor: "armor",
    gear: "gear",
    program: "program",
    weapon: "weapon",
    ammunition: "ammo",
    cyberware: "cyberware",
    vehicle: "vehicle",
};

// cyberpunkred.com names that differ from the DM Rin compendium names
const NAME_ALIASES = [
    [/^Bows\b/, "Bow"],
    [/^Constitution Arms /, "Constitutional Arms "],
    [/^Groundcar$/, "Compact Groundcar"],
];

function nameKey(name) {
    return name.toLowerCase().replace(/[®™]/g, "").replace(/-/g, " ").replace(/\s+/g, " ").trim();
}

// Second key without spaces, so "Audio Vox" finds "AudioVox"
function compactKey(name) {
    return nameKey(name).replace(/ /g, "");
}

// Third key without "and", symbols and repeated words, so "Grafted Muscle Bone Lace"
// finds "Grafted Muscle and Bone Lace" and "Linear Frame Sigma" finds "Linear Frame ∑ (Sigma)"
function looseKey(name) {
    const words = nameKey(name).replace(/&/g, " ").replace(/[^a-z0-9 ]/g, " ")
        .split(" ").filter(w => w && w !== "and");
    return `~${[...new Set(words)].join(" ")}`;
}

/**
 * Name index of world items and the system's Item compendiums.
 * Entries are { name, type, uuid, rank }, lower rank wins (world, core, other packs).
 */
export async function buildItemIndex() {
    const index = new Map();
    const add = (entry) => {
        for (const key of new Set([nameKey(entry.name), compactKey(entry.name), looseKey(entry.name)])) {
            if (!index.has(key)) index.set(key, []);
            index.get(key).push(entry);
        }
    };
    for (const item of game.items) {
        add({ name: item.name, type: item.type, uuid: item.uuid, rank: 0 });
    }
    const packs = game.packs.filter(p => p.documentName === "Item"
        && p.metadata.packageType === "system" && p.metadata.packageName === game.system.id);
    await Promise.all(packs.map(async pack => {
        const rank = pack.metadata.name.startsWith("core_") ? 1 : 2;
        const packIndex = await pack.getIndex({ fields: ["type"] });
        for (const entry of packIndex) {
            add({ name: entry.name, type: entry.type, uuid: entry.uuid, rank });
        }
    }));
    for (const list of index.values()) list.sort((a, b) => a.rank - b.rank);
    return index;
}

function lookup(index, name, kind) {
    const type = FOUNDRY_ITEM_TYPES[kind];
    for (const [pattern, replacement] of NAME_ALIASES) name = name.replace(pattern, replacement);
    let matches = index.get(nameKey(name)) ?? index.get(compactKey(name)) ?? index.get(looseKey(name)) ?? [];
    if (kind === "armor" && matches.length === 0) {
        matches = index.get(nameKey(name.replace(/ (armor|body)$/i, " (Body)"))) ?? [];
    }
    return matches.find(m => m.type === type) ?? matches[0];
}

function findItem(index, itemName, kind, alreadyUnbranded = false) {
    const normalized = normalizeItemName(itemName, kind);
    const found = lookup(index, normalized, kind);
    if (found || alreadyUnbranded) return found;

    if (kind === "ammunition" && !normalized.includes("(")) {
        const qualified = lookup(index, normalizeAmmunitionQualifier(normalized), kind);
        if (qualified) return qualified;
    }
    const unbranded = removeBrand(normalized);
    if (unbranded !== "" && unbranded !== normalized) {
        return findItem(index, unbranded, kind, true);
    }
    return undefined;
}

async function addItem(actor, entry, quantity) {
    const existing = actor.items.getName(entry.name);
    if (existing) {
        if (quantity !== undefined && "amount" in existing.system) {
            await existing.update({ "system.amount": quantity });
        }
        return existing;
    }
    const source = await fromUuid(entry.uuid);
    if (!source) return undefined;
    const itemData = source.toObject();
    delete itemData._id;
    if (quantity !== undefined && itemData.system && "amount" in itemData.system) {
        itemData.system.amount = quantity;
    }
    const [created] = await actor.createEmbeddedDocuments("Item", [itemData]);
    return created;
}

async function importList(actor, index, wanted, result) {
    for (const { name, kind, quantity } of wanted) {
        if (!name) {
            result.missing.push(`unknown ${kind}`);
            continue;
        }
        const entry = findItem(index, name, kind);
        const created = entry ? await addItem(actor, entry, quantity) : undefined;
        if (created) result.added.push(created.name);
        else result.missing.push(name);
    }
}

/** Old cyberpunkred.com export format (lists of type ids). */
function wantedV1(data) {
    const pick = (list, kind, getName) => (data[list] ?? []).map(piece => ({
        name: getName(piece), kind, quantity: piece.quantity
    }));
    return [
        ...pick("clothing", "clothing", p => CLOTHING_TYPES.get(p.clothing_type_id)),
        ...pick("armor", "armor", p => ARMOR_TYPES[Number(p.armor_type_id)]),
        ...pick("gear", "gear", p => GEAR_TYPES[p.gear_type_id]),
        ...pick("program", "program", p => PROGRAM_TYPES[p.program_type_id]),
        ...pick("weapon", "weapon", p => WEAPON_TYPES[p.weapon_type_id] !== undefined
            ? WEAPON_TYPES[p.weapon_type_id] + (WEAPON_QUALITY[p.quality] ?? "") : undefined),
        ...pick("ammunition", "ammunition", p => AMMO_TYPES[p.ammunition_type_id]),
        ...pick("cybergear", "cyberware", p => CYBERWARE_TYPES[p.cybergear_type_id]),
    ];
}

/** New cyberpunkred.com export format (version 2, items by type name). */
function wantedV2(data) {
    return Object.entries(ITEMS_KEYS_V2).flatMap(([list, kind]) =>
        Object.values(data[list] ?? {}).map(item => ({
            name: extractItemName(item), kind, quantity: item.quantity
        })));
}

/**
 * Add the export's items to the actor. Cyberware is added but not installed.
 * @returns {Promise<{added: string[], missing: string[]}>}
 */
export async function importItems(data, actor, isV2) {
    const index = await buildItemIndex();
    const result = { added: [], missing: [] };
    await importList(actor, index, isV2 ? wantedV2(data) : wantedV1(data), result);
    return result;
}
