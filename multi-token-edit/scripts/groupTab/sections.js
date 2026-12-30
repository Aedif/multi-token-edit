import { MODULE_ID, SUPPORTED_PLACEABLES } from '../constants.js';

export function getSceneGroups() {
    return canvas.scene?.getFlag(MODULE_ID, 'groups') ?? {};
}

export function getEntryName(doc) {
    return doc.name || doc.id;
}

export function matchesDocument(matcher, doc) {
    const { cleanQuery } = foundry.applications.ux.SearchFilter;
    return matcher({
        name: cleanQuery(getEntryName(doc)),
        documentName: doc.documentName,
        tags: (doc.flags.tagger?.tags ?? []).map(cleanQuery),
    });
}

const sceneSection = {
    id: 'scene',
    label: 'Scene Groups',
    build: (docs) => {
        const groups = getSceneGroups();
        const members = Map.groupBy(docs, (d) => d.getFlag(MODULE_ID, 'groupId'));
        const build = (parentId) =>
            Object.entries(groups)
                // Groups with a missing parent are shown at the root
                .filter(([, g]) => (g.parent in groups ? g.parent : null) === parentId)
                .map(([id, { name }]) => ({
                    id,
                    name,
                    docs: members.get(id) ?? [],
                    children: build(id),
                    editable: true,
                }))
                .sort((a, b) => a.name.localeCompare(b.name, game.i18n.lang));
        return build(null);
    },
};

const ungroupedSection = {
    id: 'ungrouped',
    label: 'Ungrouped',
    collapsed: true,
    build: (docs) => {
        const groups = getSceneGroups();
        // Include placeables whose group no longer exists
        const ungrouped = docs.filter((d) => !(d.getFlag(MODULE_ID, 'groupId') in groups));
        const byType = Map.groupBy(ungrouped, (d) => d.documentName);
        return SUPPORTED_PLACEABLES.filter((type) => byType.has(type)).map((type) => ({
            id: `ungrouped.${type}`,
            name: _loc(CONFIG[type].documentClass.metadata.labelPlural),
            docs: byType.get(type),
            collapsed: true,
        }));
    },
};

export const SECTIONS = [sceneSection, ungroupedSection];
