// Cyberpunk RED Importer for DM Rin Night City Edition.
// Based on the Cyberpunk RED Importer by Aaron Olkin (MIT, see LICENSE),
// rewritten for Foundry v13-v14 (DialogV2, HTMLElement hooks, no Quick Insert).
import { loadCharacter } from "./firebase.js";
import { updateLifepath } from "./importers/lifepath.js";
import { updateStats } from "./importers/stats.js";
import { updateSkills } from "./importers/skills.js";
import { importItems } from "./importers/items.js";

const MODULE_ID = "cpr-dmrin-importer";
const CODE_PATTERN = /^[A-Z0-9]{6}$/;
const { DialogV2 } = foundry.applications.api;

const t = (key, data) => data
    ? game.i18n.format(`CPRIMPORT.${key}`, data)
    : game.i18n.localize(`CPRIMPORT.${key}`);

function escape(text) {
    const div = document.createElement("div");
    div.textContent = String(text ?? "");
    return div.innerHTML;
}

function isV2Character(data) {
    return data.version === 2;
}

function isNpc(data) {
    return isV2Character(data) ? data.characterType === "NPC" : data.character_type_id === 1;
}

/* -------------------------------------------- */
/*  Import dialog                               */
/* -------------------------------------------- */

/**
 * Ask for an export code, load it, then import into the actor (or a new actor).
 * @param {Actor} [actor]  Import into this actor. Without one, a new actor is created.
 */
async function openImportDialog(actor) {
    let loaded;
    let lastCode = "";
    let timer;

    const setStatus = (dialog, text, isError = false) => {
        const status = dialog.element.querySelector(".cpr-import-status");
        status.textContent = text;
        status.classList.toggle("invalid-code", isError);
    };

    const onInput = (dialog, input) => {
        const code = input.value.trim().toUpperCase();
        if (code === lastCode) return;
        lastCode = code;
        loaded = undefined;
        const button = dialog.element.querySelector('button[data-action="import"]');
        button.disabled = true;
        clearTimeout(timer);
        if (!CODE_PATTERN.test(code)) {
            setStatus(dialog, code.length ? t("InvalidCode") : "", code.length > 0);
            return;
        }
        setStatus(dialog, t("Loading"));
        timer = setTimeout(async () => {
            try {
                const data = await loadCharacter(code);
                if (code !== lastCode) return;
                loaded = data;
                const kind = isNpc(data) ? t("TypeNpc") : t("TypeCharacter");
                setStatus(dialog, t("Found", { kind, name: data.name }));
                button.disabled = false;
            } catch (err) {
                if (code !== lastCode) return;
                console.error(`${MODULE_ID} |`, err);
                setStatus(dialog, t("LoadFailed", { error: err.message }), true);
            }
        }, 500);
    };

    const target = actor ? escape(actor.name) : t("NewActor");
    const result = await DialogV2.wait({
        window: { title: t("Title"), icon: "fa-solid fa-cloud-arrow-down" },
        classes: [MODULE_ID],
        content: `
            <p>${t("Target", { target })}</p>
            <label>${t("CodeLabel")}
                <input type="text" name="code" maxlength="6" autocomplete="off" autofocus>
            </label>
            <p class="cpr-import-status">&nbsp;</p>
            <p class="hint">${t("Hint")}</p>`,
        buttons: [
            {
                action: "import",
                label: t("ImportButton"),
                icon: "fa-solid fa-cloud-arrow-down",
                disabled: true,
                default: true,
                callback: () => loaded ?? null,
            },
            { action: "cancel", label: t("Cancel"), icon: "fa-solid fa-xmark" },
        ],
        render: (event, dialog) => {
            const input = dialog.element.querySelector('input[name="code"]');
            input.addEventListener("input", () => onInput(dialog, input));
        },
    });

    if (!result || result === "cancel") return;
    await importCharacter(result, actor);
}

/* -------------------------------------------- */
/*  Import                                      */
/* -------------------------------------------- */

async function createActorFor(data) {
    const type = isNpc(data) ? "mook" : "character";
    const name = data.name || t("NewActor");
    // CPRMookActor.create (dmrin 1.0.0) does not return the new actor, so also
    // catch it from the createActor hook.
    let hookId;
    const created = new Promise((resolve) => {
        hookId = Hooks.on("createActor", (actor, options, userId) => {
            if (userId === game.user.id && actor.type === type && actor.name === name) resolve(actor);
        });
    });
    const timeout = new Promise(resolve => setTimeout(() => resolve(undefined), 10000));
    try {
        // DM Rin's Actor.create adds core skills and cyberware when no system data is given.
        const returned = await Actor.implementation.create({ name, type, items: [] });
        const actor = returned ?? await Promise.race([created, timeout]);
        if (!actor) throw new Error(`Could not create a ${type} actor for ${name}`);
        // Core skills and cyberware are added in the same create; refetch so items are current.
        return game.actors.get(actor.id) ?? actor;
    } finally {
        Hooks.off("createActor", hookId);
    }
}

async function importCharacter(data, actor) {
    const isV2 = isV2Character(data);
    const forWhom = data.name;
    if (actor && !["character", "mook"].includes(actor.type)) {
        ui.notifications.error(t("WrongActorType"));
        return;
    }
    console.info(`${MODULE_ID} | Importing`, data, "into", actor ?? "a new actor");

    try {
        actor ??= await createActorFor(data);
        ui.notifications.info(t("Importing", { name: forWhom }));
        await updateLifepath(data, actor);
        const skills = await updateSkills(data, actor, isV2);
        const items = await importItems(data, actor, isV2);
        // Stats last, so HP and Humanity are not changed by anything added above.
        await updateStats(data, actor, isV2);
        await showSummary(actor, items, skills);
        actor.sheet.render(true);
    } catch (err) {
        console.error(`${MODULE_ID} | Failed to import ${forWhom}`, err);
        ui.notifications.error(t("Failed", { name: forWhom }));
    }
}

async function showSummary(actor, items, skills) {
    const list = (names) => `<ul>${names.map(n => `<li>${escape(n)}</li>`).join("")}</ul>`;
    const cyberware = actor.itemTypes.cyberware.filter(i => !i.system.isInstalled && !i.system.core);
    let content = `<p>${t("SummaryAdded", { count: items.added.length, name: escape(actor.name) })}</p>`;
    if (items.missing.length) content += `<p>${t("SummaryMissingItems")}</p>${list(items.missing)}`;
    if (skills.missing.length) content += `<p>${t("SummaryMissingSkills")}</p>${list(skills.missing)}`;
    if (skills.copied.length) content += `<p>${t("SummaryCopiedSkills")}</p>${list(skills.copied)}`;
    if (cyberware.length) content += `<p>${t("SummaryCyberware")}</p>${list(cyberware.map(i => i.name))}`;
    content += `<p class="hint">${t("SummaryHumanity")}</p>`;
    await DialogV2.prompt({
        window: { title: t("SummaryTitle"), icon: "fa-solid fa-list-check" },
        classes: [MODULE_ID],
        content,
        ok: { label: t("Close"), icon: "fa-solid fa-check" },
    });
}

/* -------------------------------------------- */
/*  Buttons                                     */
/* -------------------------------------------- */

function canImportInto(actor) {
    return actor?.isOwner && ["character", "mook"].includes(actor.type);
}

// DM Rin's actor sheets are ApplicationV1 (foundry.appv1.sheets.ActorSheet).
Hooks.on("getActorSheetHeaderButtons", (sheet, buttons) => {
    if (!canImportInto(sheet.actor)) return;
    buttons.unshift({
        label: t("HeaderButton"),
        class: MODULE_ID,
        icon: "fa-solid fa-cloud-arrow-down",
        onclick: () => openImportDialog(sheet.actor),
    });
});

// In case a sheet is moved to ApplicationV2 later.
Hooks.on("getHeaderControlsActorSheetV2", (sheet, controls) => {
    if (!canImportInto(sheet.actor)) return;
    controls.push({
        action: `${MODULE_ID}-import`,
        label: t("HeaderButton"),
        icon: "fa-solid fa-cloud-arrow-down",
        onClick: () => openImportDialog(sheet.actor),
    });
});

Hooks.on("renderActorDirectory", (app, html) => {
    if (!game.user.can("ACTOR_CREATE")) return;
    const actions = html.querySelector(".header-actions");
    if (!actions || actions.querySelector(`.${MODULE_ID}`)) return;
    const button = document.createElement("button");
    button.type = "button";
    button.classList.add(MODULE_ID);
    button.innerHTML = `<i class="fa-solid fa-cloud-arrow-down"></i> ${t("DirectoryButton")}`;
    button.addEventListener("click", () => openImportDialog());
    actions.append(button);
});

Hooks.once("ready", () => {
    if (game.system.id !== "cyberpunk-red-core-dmrin") {
        console.warn(`${MODULE_ID} | Built for cyberpunk-red-core-dmrin, this world uses ${game.system.id}.`);
    }
    game.modules.get(MODULE_ID).api = { openImportDialog, importCharacter, loadCharacter };
});
