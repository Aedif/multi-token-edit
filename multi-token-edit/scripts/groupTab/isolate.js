import { MODULE_ID, SUPPORTED_PLACEABLES } from '../constants.js';
import { libWrapper } from '../libs/shim/shim.js';
import { getGroupId } from './sections.js';

const isolated = new Set(); // group ids
let sceneId = null;
let hooks = [];

export function registerIsolation() {
    libWrapper.register(
        MODULE_ID,
        'foundry.canvas.placeables.PlaceableObject.prototype.isFilteredOut',
        function (wrapped) {
            if (isolated.size && !this.isPreview && !isolated.has(getGroupId(this.document))) return true;
            return wrapped();
        },
        'MIXED',
    );
}

export function isIsolating() {
    return isolated.size > 0;
}

export function isIsolated(groupId) {
    return isolated.has(groupId);
}

export function setIsolated(groupIds, active) {
    for (const id of groupIds) active ? isolated.add(id) : isolated.delete(id);

    handleHooks();
    refresh();
}

function handleHooks() {
    if (hooks.length && !isolated.size) {
        for (const [name, id] of hooks) Hooks.off(name, id);
        hooks = [];
    } else if (!hooks.length && isolated.size) {
        for (const type of SUPPORTED_PLACEABLES) {
            hooks.push([
                `update${type}`,
                Hooks.on(`update${type}`, (doc, change) => {
                    if (isolated.size && change.flags?.[MODULE_ID]) doc.object?.renderFlags.set({ refreshState: true });
                }),
            ]);
            hooks.push([
                'canvasInit',
                Hooks.on('canvasInit', () => {
                    if (canvas.scene?.id !== sceneId) {
                        isolated.clear();
                        handleHooks();
                    }
                    sceneId = canvas.scene?.id;
                }),
            ]);
        }
    }
}

function refresh() {
    for (const type of SUPPORTED_PLACEABLES) {
        canvas.getLayerByEmbeddedName(type)?.setAllRenderFlags({ refreshState: true });
    }
}
