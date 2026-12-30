import { MODULE_ID, SUPPORTED_PLACEABLES } from '../constants.js';
import { DOC_ICONS } from '../presets/preset.js';
import { buildQueryMatcher } from '../presets/search.js';
import { SECTIONS, getEntryName, getSceneGroups, matchesDocument } from './sections.js';

export const TAB = 'meGroups';
const COLLECTIONS = ['tokens', 'tiles', 'drawings', 'walls', 'lights', 'sounds', 'notes', 'regions'];
const GROUPS_PATH = `flags.${MODULE_ID}.groups`;
const MEMBER_PATH = `flags.${MODULE_ID}.groupId`;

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
        context.sections = SECTIONS.map(({ id, label, build }) =>
            this.#prepareNode({ id, name: label, children: build(docs) }),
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
            count: docs.length + children.reduce((n, c) => n + c.count, 0),
            children: showContents ? children : [],
            entries: showContents
                ? docs.map((d) => this.#prepareEntry(d)).sort((a, b) => a.name.localeCompare(b.name, game.i18n.lang))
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
        const groupEl = target.closest('[data-group-id]');
        if (groupEl.classList.contains('collapsed')) return GroupsTab.#onToggleGroup.call(this, event, target);

        const docs = this.#getMembers(groupEl.dataset.groupId).filter((d) => d.rendered);
        if (!docs.length || docs.some((d) => d.documentName !== docs[0].documentName)) return;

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
        if (doc.object.controlled) doc.object.release();
        else {
            doc.layer.activate({ tool: 'select' });
            doc.object.control({ force: true, releaseOthers: !event.shiftKey });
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
        return scene.update({ [`${GROUPS_PATH}.${foundry.utils.randomID()}`]: { name, parent } });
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
        this.#applySearch();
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
}
