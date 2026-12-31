import { MODULE_ID, SUPPORTED_PLACEABLES } from '../constants.js';
import { PresetAPI } from '../presets/collection.js';
import { DOC_ICONS } from '../presets/preset.js';
import { buildQueryMatcher } from '../presets/search.js';
import { isIsolated, setIsolated } from './isolate.js';
import { SECTIONS, getEntryName, getGroupTree, getSceneGroups, getTreeIds, matchesDocument } from './sections.js';

export const TAB = 'meGroups';
const COLLECTIONS = ['tokens', 'tiles', 'drawings', 'walls', 'lights', 'sounds', 'notes', 'regions'];
const GROUPS_PATH = `flags.${MODULE_ID}.groups`;
const MEMBER_PATH = `flags.${MODULE_ID}.groupId`;
const GROUP_DRAG_TYPE = `${MODULE_ID}.group`;

const { HandlebarsApplicationMixin, DialogV2 } = foundry.applications.api;
const { AbstractSidebarTab } = foundry.applications.sidebar;
const { DragDrop, SearchFilter, TextEditor } = foundry.applications.ux;

export class GroupsTab extends HandlebarsApplicationMixin(AbstractSidebarTab) {
    static tabName = TAB;

    static DEFAULT_OPTIONS = {
        classes: ['flexcol', 'placeables-sidebar', 'mass-edit-groups'],
        window: { title: 'Placeable Groups' },
        actions: {
            createGroup: GroupsTab.#onCreateGroup,
            toggleGroup: GroupsTab.#onToggleGroup,
            selectGroup: GroupsTab.#onSelectGroup,
            selectEntry: GroupsTab.#onSelectEntry,
            isolateGroup: GroupsTab.#onIsolateGroup,
        },
    };

    static PARTS = {
        search: { template: `modules/${MODULE_ID}/templates/groups-tab/groups-tab-search.hbs` },
        directory: {
            template: `modules/${MODULE_ID}/templates/groups-tab/groups-tab.hbs`,
            templates: [`modules/${MODULE_ID}/templates/groups-tab/groups-tab-group.hbs`],
            scrollable: [''],
        },
    };

    #scene = null;
    #nodes = new Map();
    #toggled = new Set();
    #matcher = null;
    #searchFilter = new SearchFilter({
        inputSelector: 'input[type=search]',
        contentSelector: '.directory-wrapper',
        callback: (event, query) => {
            this.#matcher = query ? (buildQueryMatcher(query) ?? this.#matcher) : null;
            this.render(); // collapsed groups only have rows while searching
        },
    });
    #dragDrop = new DragDrop.implementation({
        dragSelector: '.placeable-entry, .group-header',
        dropSelector: '.directory-wrapper',
        permissions: { drop: () => game.user.isGM },
        callbacks: {
            dragstart: this.#onDragStart.bind(this),
            dragover: this.#onDragOver.bind(this),
            dragleave: this.#onDragLeave.bind(this),
            dragend: this.#clearDropTarget.bind(this),
            drop: this.#onDrop.bind(this),
        },
    });

    get groups() {
        return canvas.scene?.getFlag(MODULE_ID, 'groups') ?? {};
    }

    _canRender(options) {
        if (game.settings.get('core', 'noCanvas')) return false;
        const { renderContext: ctx, renderData } = options;
        if (!ctx || ctx === 'updateScene') return;

        if (COLLECTIONS.some((c) => ctx === `create${c}` || ctx === `delete${c}`)) return;
        // Ignore updates that don't affect the list
        const relevant = ['name', 'flags', 'hidden', 'locked', 'levels', 'level'];
        if (COLLECTIONS.some((c) => ctx === `update${c}`) && renderData?.some((u) => relevant.some((k) => k in u)))
            return;
        return false;
    }

    _configureRenderOptions(options) {
        super._configureRenderOptions(options);
        if (!options.isFirstRender) options.parts = ['directory'];
    }

    async close(options) {
        if (options?.renderContext !== 'deleteScene') return super.close(options);
    }

    async _prepareContext(options) {
        const context = await super._prepareContext(options);
        const docs = this.#getDocuments();
        this.#nodes.clear();
        context.sections = SECTIONS.map(({ id, label, collapsed, build }) =>
            this.#prepareNode({ id, name: label, collapsed, children: build(docs) }),
        );
        return context;
    }

    #prepareNode(node) {
        this.#nodes.set(node.id, node);
        const children = (node.children ?? []).map((c) => this.#prepareNode(c));
        const docs = (node.docs ?? []).filter((d) => d.visible);
        const collapsed = !!node.collapsed !== this.#toggled.has(node.id);
        const showContents = !collapsed || !!this.#matcher;
        return {
            id: node.id,
            name: node.name,
            collapsed,
            open: showContents,
            isolated: isIsolated(node.id),
            count: docs.length + children.reduce((n, c) => n + c.count, 0),
            children: showContents ? children : [],
            entries: showContents
                ? docs
                      .map((d) => this.#prepareEntry(d))
                      .sort((a, b) => a.type.localeCompare(b.type) || a.name.localeCompare(b.name, game.i18n.lang))
                : [],
        };
    }

    #prepareEntry(d) {
        return {
            id: d.id,
            type: d.documentName,
            uuid: d.uuid,
            name: getEntryName(d),
            icon: DOC_ICONS[d.documentName],
            css: d.object?.controlled ? 'active' : '',
            hidden: d.hidden,
            locked: d.locked,
        };
    }

    async _onFirstRender(context, options) {
        await super._onFirstRender(context, options);
        this.#searchFilter.bind(this.element);
        const opts = { fixed: true, parentClassHooks: false };
        for (const type of SUPPORTED_PLACEABLES) {
            this._createContextMenu(() => this._getEntryContextOptions(type), `.placeable-entry[data-type="${type}"]`, {
                ...opts,
                hookName: 'getMassEditGroupEntryContextOptions',
            });
        }
        this._createContextMenu(this._getGroupContextOptions, '.group-header', {
            ...opts,
            hookName: 'getMassEditGroupContextOptions',
        });
    }

    hoverEntry(object, hover) {
        this.element
            ?.querySelectorAll(`[data-uuid="${object.document.uuid}"]`)
            .forEach((li) => li.classList.toggle('hovered', hover));
    }

    #onHoverInEntry(event) {
        if (!event.target.matches('[data-entry-id]') || !canvas.ready) return;
        fromUuidSync(event.target.dataset.uuid)?.object?._onHoverIn(event, {
            hoverOutOthers: true,
            updateLegend: false,
        });
    }

    #onHoverOutEntry(event) {
        if (!event.target.matches('[data-entry-id]') || !canvas.ready) return;
        fromUuidSync(event.target.dataset.uuid)?.object?._onHoverOut(event, { updateLegend: false });
    }

    #applySearch() {
        if (!this.element) return;
        const matcher = this.#matcher;
        const { cleanQuery } = SearchFilter;

        const matchGroups = !/(^|[\s(])-\S/.test(this.#searchFilter.query);
        const testGroup = (li) => !matcher || (matchGroups && matcher(null, { name: cleanQuery(li.dataset.name) }));
        const testEntry = (li) => {
            const doc = fromUuidSync(li.dataset.uuid);
            return !!doc && matchesDocument(matcher, doc);
        };

        const filterChildren = (parent, matches) => {
            let visible = false;
            for (const child of parent.querySelector(':scope > .placeable-directory').children) {
                const show = child.matches('.placeable-group')
                    ? filterGroup(child, matches)
                    : matches || testEntry(child);
                child.hidden = !show;
                visible ||= show;
            }
            parent.classList.toggle('searching', !!matcher); // overrides collapsed
            return visible;
        };

        // A matching group shows all its contents; a matching child keeps its parents visible
        const filterGroup = (li, parentMatches) => {
            const matches = parentMatches || testGroup(li);
            return filterChildren(li, matches) || matches;
        };

        for (const section of this.element.querySelectorAll('.groups-section')) {
            const visible = filterChildren(section, false);
            section.hidden = !!matcher && !visible;
        }
    }

    static #onCreateGroup() {
        return this.#createGroup();
    }

    static #onToggleGroup(event, target) {
        const { groupId } = target.closest('[data-group-id]').dataset;
        if (!this.#toggled.delete(groupId)) this.#toggled.add(groupId);
        this.render();
    }

    static #onSelectGroup(event, target) {
        return GroupsTab.#onToggleGroup.call(this, event, target);

        const groupEl = target.closest('[data-group-id]');
        if (groupEl.classList.contains('collapsed')) return GroupsTab.#onToggleGroup.call(this, event, target);

        let docs = this.#getMembers(groupEl.dataset.groupId).filter(
            (d) => d.rendered && d.canUserModify(game.user, 'update'),
        );
        if (!docs.length) return;

        // Cycle through and select different document types
        if (docs.some((d) => d.documentName !== docs[0].documentName)) {
            const byType = Map.groupBy(docs, (d) => d.documentName);
            const types = SUPPORTED_PLACEABLES.filter((t) => byType.has(t));
            let index = types.findIndex((t) => byType.get(t).some((d) => d.object.controlled));
            const partial = index !== -1 && byType.get(types[index]).some((d) => !d.object.controlled);
            if (!partial) index = (index + 1) % types.length;
            docs = byType.get(types[index]);
        }

        const layer = docs[0].layer;
        layer.activate({ tool: 'select' });
        layer.releaseAll();
        for (const d of docs) d.object.control({ force: true, releaseOthers: false, renderSidebar: false });
        ui.placeables.render();
        ui.placeablesPalette?.render();
    }

    static #onSelectEntry(event, target) {
        const doc = fromUuidSync(target.dataset.uuid);
        if (!doc?.rendered) return;

        if (event.detail > 1) {
            canvas.pan({ x: doc.object.center.x, y: doc.object.center.y });
            return;
        }

        if (doc.object.controlled) doc.object.release();
        else {
            doc.layer.activate({ tool: 'select' });
            doc.object.control({ force: true, releaseOthers: !event.shiftKey && !event.ctrlKey });
        }
    }

    _getEntryContextOptions(type) {
        return [
            ...this.#getCoreContextOptions(type),
            {
                label: 'Remove from Group',
                icon: 'fa-solid fa-link-slash',
                visible: (li) => !!this.#nodes.get(li.closest('[data-group-id]').dataset.groupId)?.editable,
                onClick: (event, li) => {
                    const doc = fromUuidSync(li.dataset.uuid);
                    if (!doc) return;
                    const docs = doc.object?.controlled ? doc.layer.controlled.map((o) => o.document) : [doc];
                    return this.#updateDocuments(
                        docs.filter((d) => d.getFlag(MODULE_ID, 'groupId')),
                        { [MEMBER_PATH]: _del },
                    );
                },
            },
        ];
    }

    // Borrow options from the core tab
    #getCoreContextOptions(type) {
        const TabClass = CONFIG[type].sidebar?.applicationClass;
        if (!TabClass) return [];
        const tab = new TabClass({
            collectionName: foundry.documents.Scene.getCollectionName(type),
            directory: ui.placeables,
        });
        const options = tab._getEntryContextOptions();
        // Include options other modules add to the core menu
        Hooks.callAll(`get${type}PlaceableContextOptions`, tab, options);
        return options;
    }

    _getGroupContextOptions() {
        const getId = (header) => header.closest('[data-group-id]').dataset.groupId;
        const update = (change) => (event, header) => this.#updateDocuments(this.#getMembers(getId(header)), change);
        const isEditable = (header) => !!this.#nodes.get(getId(header))?.editable;
        return [
            {
                label: 'Create Subgroup',
                icon: 'fa-solid fa-folder-plus',
                visible: isEditable,
                onClick: (event, header) => this.#createGroup(getId(header)),
            },
            {
                label: 'Add Selected',
                icon: 'fa-solid fa-plus',
                visible: (header) => isEditable(header) && !!canvas.activeLayer?.controlled?.length,
                onClick: (event, header) =>
                    this.#updateDocuments(
                        canvas.activeLayer.controlled.map((o) => o.document),
                        { [MEMBER_PATH]: getId(header) },
                    ),
            },
            {
                label: 'Create Preset',
                icon: 'fa-solid fa-books',
                visible: (header) => true,
                onClick: async (event, header) => {
                    const id = getId(header);
                    const groups = getGroupTree(id);
                    const preset = await PresetAPI.createPresetFromDocument(this.#getMembers(id), {
                        name: this.#nodes.get(id).name,
                        metadata: groups ? { groups } : {},
                    });
                    if (preset) ui.notifications.info('New Preset: ' + preset.name);
                },
            },
            { label: 'SIDEBAR.PLACEABLES.ACTIONS.Lock', icon: 'fa-solid fa-lock', onClick: update({ locked: true }) },
            {
                label: 'SIDEBAR.PLACEABLES.ACTIONS.Unlock',
                icon: 'fa-solid fa-lock-open',
                onClick: update({ locked: false }),
            },
            {
                label: 'SIDEBAR.PLACEABLES.ACTIONS.Hide',
                icon: 'fa-solid fa-eye-slash',
                onClick: update({ hidden: true }),
            },
            { label: 'SIDEBAR.PLACEABLES.ACTIONS.Show', icon: 'fa-solid fa-eye', onClick: update({ hidden: false }) },
            {
                label: 'Delete Group',
                icon: 'fa-solid fa-trash',
                visible: isEditable,
                onClick: (event, header) => this.#deleteGroup(getId(header)),
            },
        ];
    }

    async #createGroup(parent = null) {
        const scene = canvas.scene;
        if (!scene) return;
        const data = await DialogV2.input({
            window: { title: parent ? 'Create Subgroup' : 'Create Group' },
            content: '<input type="text" name="name" placeholder="New Group" autofocus>',
        });
        if (!data) return;
        if (parent) this.#toggled.delete(parent);
        const name = data.name?.trim() || 'New Group';

        return createGroup(name, scene, parent);
    }

    // Subgroups and placeables move up to the deleted group's parent
    async #deleteGroup(id) {
        const groups = getSceneGroups();
        const parent = groups[id].parent in groups ? groups[id].parent : null;
        const direct = this.#nodes.get(id).docs;
        await this.#updateDocuments(direct, { [MEMBER_PATH]: parent ?? _del });

        const update = { [`${GROUPS_PATH}.${id}`]: _del };
        for (const [childId, g] of Object.entries(groups)) {
            if (g.parent === id) update[`${GROUPS_PATH}.${childId}.parent`] = parent;
        }
        setIsolated([id], false);
        return canvas.scene.update(update);
    }

    #getDocuments() {
        return COLLECTIONS.flatMap((c) => canvas.scene?.[c].contents ?? []);
    }

    // Members of the group and all of its subgroups
    #getMembers(id) {
        const node = this.#nodes.get(id);
        if (!node) return [];
        return [...(node.docs ?? []), ...(node.children ?? []).flatMap((c) => this.#getMembers(c.id))];
    }

    async #updateDocuments(docs, change) {
        const [field] = Object.keys(change)[0].split('.');
        const valid = docs.filter((d) => d.schema.has(field));
        for (const [name, members] of Map.groupBy(valid, (d) => d.documentName)) {
            await canvas.scene.updateEmbeddedDocuments(
                name,
                members.map((d) => ({ _id: d.id, ...change })),
            );
        }
    }

    async _onRender(context, options) {
        await super._onRender(context, options);
        if (!this.options.embedded) this.#registerSceneApp();
        this.#dragDrop.bind(this.element);
        this.#applySearch();
        for (const li of this.element.querySelectorAll('[data-entry-id]')) {
            li.addEventListener('pointerenter', this.#onHoverInEntry.bind(this), { passive: true });
            li.addEventListener('pointerleave', this.#onHoverOutEntry.bind(this), { passive: true });
        }
    }

    #registerSceneApp() {
        if (this.#scene !== canvas.scene) {
            if (this.#scene) delete this.#scene.apps[this.id];
            this.#scene = canvas.scene;
        }
        if (this.#scene) this.#scene.apps[this.id] = this;
    }

    // Required for integration within the Placeable Directory
    // Can be removed if we ever drop support for it
    async _renderFrame(options) {
        const frame = await super._renderFrame(options);
        if (this.options.embedded) {
            delete frame.dataset.tab;
            delete frame.dataset.group;
            frame.classList.remove('tab', 'sidebar-tab');
            frame.classList.add('placeable-tab');
        }
        return frame;
    }

    // === Drag/Drop ===

    #onDragStart(event) {
        const el = event.currentTarget;
        const data = el.matches('.group-header')
            ? { type: GROUP_DRAG_TYPE, groupId: el.closest('[data-group-id]').dataset.groupId }
            : fromUuidSync(el.dataset.uuid)?.toDragData();
        if (data) event.dataTransfer.setData('text/plain', JSON.stringify(data));
    }

    #getDropTarget(event) {
        const el = event.target.closest('[data-group-id]');
        if (!el || this.#nodes.get(el.dataset.groupId)?.editable) return el;
        return el.closest('.groups-section');
    }

    #onDragOver(event) {
        const target = this.#getDropTarget(event);
        if (target?.classList.contains('droptarget')) return;
        this.#clearDropTarget();
        target?.classList.add('droptarget');
    }

    #onDragLeave(event) {
        if (!event.currentTarget.contains(event.relatedTarget)) this.#clearDropTarget();
    }

    #clearDropTarget() {
        this.element.querySelectorAll('.droptarget').forEach((el) => el.classList.remove('droptarget'));
    }

    async #onDrop(event) {
        const targetId = this.#getDropTarget(event)?.dataset.groupId;
        this.#clearDropTarget();
        if (!targetId) return;

        const data = TextEditor.implementation.getDragEventData(event);
        if (data.type === GROUP_DRAG_TYPE) {
            if (this.#nodes.get(data.groupId)?.editable) return this.#moveGroup(data.groupId, targetId);
            return this.#moveDocuments(this.#getMembers(data.groupId), targetId); // e.g. all ungrouped tiles
        }

        if (!SUPPORTED_PLACEABLES.includes(data.type)) return;
        const doc = fromUuidSync(data.uuid);
        if (doc?.parent !== canvas.scene) return;
        // Move the whole selection if this entry is part of it
        const docs = doc.object?.controlled ? doc.layer.controlled.map((o) => o.document) : [doc];
        return this.#moveDocuments(docs, targetId);
    }

    #moveDocuments(docs, targetId) {
        const getGroup = (d) => d.getFlag(MODULE_ID, 'groupId');
        if (targetId === 'ungrouped') {
            return this.#updateDocuments(docs.filter(getGroup), { [MEMBER_PATH]: _del });
        }
        if (!this.#nodes.get(targetId)?.editable) return;
        return this.#updateDocuments(
            docs.filter((d) => getGroup(d) !== targetId),
            { [MEMBER_PATH]: targetId },
        );
    }

    #moveGroup(id, targetId) {
        const groups = getSceneGroups();
        const parent = targetId === 'scene' ? null : targetId;
        if (parent && !(parent in groups)) return; // dropped on another section
        // Can't move a group into itself or one of its subgroups
        for (let p = parent; p; p = groups[p]?.parent) if (p === id) return;
        if ((groups[id].parent ?? null) === parent) return;
        return canvas.scene.update({ [`${GROUPS_PATH}.${id}.parent`]: parent });
    }

    static #onIsolateGroup(event, target) {
        const { groupId } = target.closest('[data-group-id]').dataset;
        const ids = event.shiftKey || event.ctrlKey ? [groupId] : getTreeIds(this.#nodes.get(groupId));
        setIsolated(ids, !isIsolated(groupId));
        this.render();
    }
}

export async function createGroup(name, scene = canvas.scene, parent = null) {
    if (scene) {
        const groupId = foundry.utils.randomID();
        await scene.update({ [`${GROUPS_PATH}.${groupId}`]: { name, parent } });
        return groupId;
    }
}

export function assignGroupId(data, groupId) {
    foundry.utils.setProperty(data, MEMBER_PATH, groupId);
}
