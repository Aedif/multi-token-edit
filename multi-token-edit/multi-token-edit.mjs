import { showMassEdit, showGenericForm } from './applications/multiConfig.js';
import { createDocuments, isResponsibleGM, resolveCreateDocumentRequest, TagInput } from './scripts/utils.js';
import { libWrapper } from './scripts/libs/shim/shim.js';
import { enableSelectToolEnhancements } from './scripts/tools/selectTool.js';
import { PresetAPI, PresetStorage } from './scripts/presets/collection.js';
import { openPresetBrowser, registerPresetBrowserHooks } from './scripts/presets/browser/browserApp.js';
import { registerKeybinds, registerSettings } from './scripts/settings.js';
import { BrushMenu, activateBrush, deactivateBush, openBrushMenu } from './scripts/brush.js';
import { Migrator } from './scripts/presets/migration/migration.js';
import { performMassSearch, performMassUpdate } from './applications/formUtils.js';
import { registerSideBarPresetDropListener } from './scripts/presets/utils.js';
import { LinkerAPI, registerLinkerHooks } from './scripts/linker/linker.js';
import { MODULE_ID, PIVOTS } from './scripts/constants.js';
import { registerScenescapeHooks, Scenescape } from './scripts/scenescape/scenescape.js';
import { Spawner } from './scripts/presets/spawner.js';
import { registerBehaviors } from './scripts/behaviors/behaviors.js';
import { openBag } from './scripts/presets/browser/bag/bagApp.js';
import { openCategoryBrowser } from './scripts/presets/categoryBrowserApp.js';
import { registerPresetDragDropHooks, registerPresetHandlebarPartials } from './scripts/presets/containerAppV2.js';
import { FileIndexerAPI } from './scripts/presets/fileIndexer.js';
import { TransformBus, MassTransformer } from './scripts/transformer.js';
import { registerBlackBarHooks } from './scripts/auxilaryFeatures/blackbars.js';
import { registerSceneConfigHooks } from './scripts/auxilaryFeatures/sceneConfig.js';
import { registerDragUploadHooks } from './scripts/auxilaryFeatures/dragUpload.js';
import { initRegisters } from './scripts/auxilaryFeatures/registers.js';
import { registerMultiTagElement } from './scripts/libs/foundry/tags.js';
import { tileToRegion } from './scripts/levelUtils.js';
import { registerGroupsTab } from './scripts/groupTab/register.js';

globalThis.MassTransformer = MassTransformer;

globalThis.MassEdit = {
    showGenericForm,
    performMassUpdate,
    performMassSearch,
    showMassEdit,
    getPreset: PresetStorage.retrieveSingle.bind(PresetStorage),
    getPresets: PresetStorage.retrieve.bind(PresetStorage),
    createPreset: PresetAPI.createPreset,
    createPresetFromPlaceable: PresetAPI.createPresetFromPlaceable,
    updatePresetTags: PresetAPI.updateTags,
    spawnPreset: Spawner.spawnPreset,
    activateBrush: activateBrush,
    openBag,
    openCategoryBrowser,
    deactivateBrush: deactivateBush,
    openBrushMenu: openBrushMenu,
    migratePack: (pack, options = {}) => Migrator.migratePack(pack, options),
    migrateAllPacks: (options = {}) => Migrator.migrateAllPacks(options),
    migrateScene: (scene, opts1, opts2) => Migrator.migrateScene(scene, opts1, opts2),
    linker: LinkerAPI,
    PIVOTS: PIVOTS,
    openPresetBrowser,
    FileIndexer: FileIndexerAPI,
    recoverPresetIndex: PresetStorage._recoverIndex.bind(PresetStorage),
    exportPresets: PresetStorage.exportPresets,
    importScenes: async (options = {}) => {
        const { importScenes } = await import('./scripts/presets/fauxSceneImporter.js');
        return importScenes((options = {}));
    },
    tileToRegion,
};

// Initialize module
Hooks.once('init', () => {
    game.modules.get(MODULE_ID).api = {
        ...globalThis.MassEdit,
    };

    // Initialize functions which can be used by other modules to register some kind of extension to MassEdit functionality
    initRegisters();
    //Register region behaviors
    registerBehaviors();
    // Allow users to drop AmbientSound presets onto playlists
    registerSideBarPresetDropListener();
    // Handle preset drag drop onto canvas
    registerPresetDragDropHooks();
    // Linker related hooks
    registerLinkerHooks();
    // TODO: Replace with Foundry native Tag input field implementation
    TagInput.registerHandlebarsHelper();
    // Partials used for Preset rendering
    registerPresetHandlebarPartials();
    // Enable select tool enhancements
    enableSelectToolEnhancements();
    // Settings/Keybindings
    registerSettings();
    registerKeybinds();
    // Scenescapes
    registerScenescapeHooks();
    // Drag Upload
    registerDragUploadHooks();
    // Preset compendiums
    PresetStorage._init();
    // Groups Tab
    registerGroupsTab();

    // Temp fix until native support
    registerMultiTagElement();

    // Register mouse wheel listener by inserting it just before the Foundry's MouseManager
    // If we're in some kind of placeable preview we want to handle preview transformations and
    // stop propagation to other wheel related functions
    libWrapper.register(
        MODULE_ID,
        'foundry.helpers.interaction.MouseManager.prototype._activateListeners',
        function (wrapped, ...args) {
            window.addEventListener(
                'wheel',
                (event) => {
                    if (
                        (TransformBus.active() || BrushMenu.isActive()) &&
                        (event.ctrlKey ||
                            event.shiftKey ||
                            event.metaKey ||
                            event.altKey ||
                            game.keyboard.downKeys.has('KeyZ') ||
                            game.keyboard.downKeys.has('Space'))
                    ) {
                        // Prevent zooming the entire browser window
                        if (event.ctrlKey || event.altKey) event.preventDefault();

                        let dy = (event.delta = event.deltaY);
                        if (event.shiftKey && dy === 0) {
                            dy = event.delta = event.deltaX;
                        }
                        if (dy === 0) return;

                        if (event.altKey || game.keyboard.downKeys.has('Space'))
                            TransformBus.addScaling(event.delta < 0 ? 0.05 : -0.05);
                        else if ((event.ctrlKey || event.metaKey) && event.shiftKey)
                            BrushMenu.iterate(event.delta >= 0, true);
                        else if (event.ctrlKey || event.metaKey) TransformBus.addRotation(event.delta < 0 ? 2.5 : -2.5);
                        else if (event.shiftKey) TransformBus.addRotation(event.delta < 0 ? 15 : -15);
                        else if (game.keyboard.downKeys.has('KeyZ')) {
                            let delta = event.delta < 0 ? 1 : -1;
                            if (Scenescape.active) delta = delta * Scenescape.depth * 0.01;
                            TransformBus.addElevation(delta);
                        }

                        event.stopImmediatePropagation();
                    }
                },
                { passive: false },
            );

            return wrapped(...args);
        },
        'WRAPPER',
    );

    // Prevent placeable highlighting if a preview transformer is active
    libWrapper.register(
        MODULE_ID,
        'foundry.canvas.Canvas.prototype.highlightObjects',
        function (wrapped, ...args) {
            if (MassTransformer.active()) return;
            return wrapped(...args);
        },
        'MIXED',
    );

    // Add SceneControl option to open Mass Edit form
    if (game.settings.get(MODULE_ID, 'presetSceneControl')) {
        libWrapper.register(
            MODULE_ID,
            'foundry.applications.ui.SceneNavigation.prototype._getContextMenuOptions',
            function (wrapped, ...args) {
                const options = wrapped(...args);
                options.push({
                    name: 'Mass Edit',
                    icon: '<i class="fa-solid fa-pen-to-square"></i>',
                    condition: game.user.isGM,
                    callback: (li) => {
                        const sceneId = $(li).attr('data-scene-id');
                        showMassEdit(game.scenes.get(sceneId));
                    },
                });
                return options;
            },
            'WRAPPER',
        );
    }

    registerPresetBrowserHooks();
    registerBlackBarHooks();
    registerSceneConfigHooks();

    // Handle broadcasts
    // Needed to allow players to spawn Presets by delegating create document request to GMs
    game.socket?.on(`module.${MODULE_ID}`, async (message) => {
        const args = message.args;

        if (message.handlerName === 'document' && message.type === 'UPDATE') {
            if (!isResponsibleGM()) return;

            game.scenes.get(args.sceneID).updateEmbeddedDocuments(args.documentName, args.updates, args.context);
        } else if (message.handlerName === 'document' && message.type === 'CREATE') {
            if (!isResponsibleGM()) return;

            const documents = await createDocuments(args.documentName, args.data, args.sceneID, args.options);
            const documentIDs = documents.map((d) => d.id);

            const message = {
                handlerName: 'document',
                args: {
                    requestID: args.requestID,
                    sceneID: args.sceneID,
                    documentName: args.documentName,
                    documentIDs,
                },
                type: 'RESOLVE',
            };
            game.socket.emit(`module.${MODULE_ID}`, message);
        } else if (message.handlerName === 'document' && message.type === 'DELETE') {
            if (!isResponsibleGM()) return;
            await game.scenes.get(args.sceneId).deleteEmbeddedDocuments(args.documentName, args.ids);
        } else if (message.handlerName === 'document' && message.type === 'RESOLVE') {
            resolveCreateDocumentRequest(args);
        }
    });

    Hooks.callAll('MassEdit.ready');
});

// Deactivate brush/picker on scene change

Hooks.on('canvasReady', () => {
    BrushMenu.close();
    MassTransformer.destroyCrosshair();
    TransformBus.clear();
});

// Attach Mass Config buttons to Token and Tile HUDs
Hooks.on('renderTokenHUD', (hud, html, tokenData) => {
    if (canvas.tokens.controlled.length >= 2) {
        $(html)
            .find('.control-icon[data-action="config"]')
            .after(
                `<div class="control-icon" data-action="massConfig">
          <i class="fas fa-cogs"></i>
        </div>`,
            );
        $(html).on('click', '[data-action="massConfig"]', () => {
            showMassEdit();
        });
    }
});
Hooks.on('renderTileHUD', (hud, html, tileData) => {
    const controlledTiles = canvas.background
        ? canvas.background.controlled.concat(canvas.foreground.controlled)
        : canvas.tiles.controlled;

    if (controlledTiles.length >= 2) {
        $(html)
            .find('.control-icon[data-action="underfoot"]')
            .after(
                `<div class="control-icon" data-action="massConfig">
          <i class="fas fa-cogs"></i>
        </div>`,
            );
        $(html).on('click', '[data-action="massConfig"]', () => {
            showMassEdit();
        });
    }
});

// Monks Active Tiles - Register Tile actions
// Hooks.on('setupTileActions', (...args) => {
//     import('./scripts/auxilaryFeatures/matt.js').then((module) => module.registerActions(...args));
// });
