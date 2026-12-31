import { SUPPORTED_PLACEABLES } from '../constants.js';
import { GroupsTab, TAB } from './groupsApp.js';
import { registerIsolation } from './isolate.js';

const EMBED_IN_PLACEABLES = true;

export function registerGroupsTab() {
    if (EMBED_IN_PLACEABLES) registerPlaceablesTab();
    else registerSidebarTab();

    registerIsolation();
}

function registerPlaceablesTab() {
    const { ApplicationV2 } = foundry.applications.api;

    CONFIG.ui.placeables = class extends CONFIG.ui.placeables {
        #groupsActive = false;
        #groupsTab;

        _getTabsConfig(group) {
            const config = super._getTabsConfig(group);
            if (group === 'sheet') {
                config.tabs.push({
                    id: TAB,
                    icon: 'fa-solid fa-object-group',
                    label: 'Placeable Groups',
                    disabled: !canvas.scene,
                });
            }
            return config;
        }

        _prepareTabs(group) {
            if (group === 'sheet' && this.#groupsActive) this.tabGroups.sheet = TAB;
            return super._prepareTabs(group);
        }

        _canRender(options) {
            if (!this.#groupsActive) return super._canRender(options);
            return GroupsTab.prototype._canRender.call(this, options);
        }

        changeTab(tab, group, options) {
            if (group !== 'sheet') return super.changeTab(tab, group, options);
            this.#groupsActive = tab === TAB;
            if (this.#groupsActive) {
                // skip core's override, which activates a matching scene control
                ApplicationV2.prototype.changeTab.call(this, tab, group, options);
                this.render();
            } else {
                super.changeTab(tab, group, options);
                if (canvas.activeLayer?.options.name === tab) this.render();
            }
            canvas.activeLayer?.setAllRenderFlags?.({ refreshState: true });
        }

        async _renderTab(context, options) {
            if (!this.#groupsActive) return super._renderTab(context, options);
            this.tab?._onDeactivateTab(); // previous core tab
            const app = (this.#groupsTab ??= new GroupsTab({
                id: `${TAB}-embedded${this.isPopout ? '-popout' : ''}`,
                embedded: true,
            }));
            await app.render({ force: true });
            app.element.dataset.applicationPart = 'tab';
            const prior = this.element.querySelector('[data-application-part=tab]');
            if (app.element !== prior) prior.replaceWith(app.element);
        }

        hoverEntry(object, hover) {
            if (!this.#groupsActive) return super.hoverEntry(object, hover);
            this.#groupsTab?.hoverEntry(object, hover);
        }

        // previous tab's filter makes objects look filtered out
        isEntryVisible(object) {
            return this.#groupsActive || super.isEntryVisible(object);
        }
    };
}

export function registerSidebarTab() {
    CONFIG.ui[TAB] = GroupsTab;

    const Sidebar = CONFIG.ui.sidebar;
    Sidebar.TABS = Object.fromEntries(
        Object.entries(Sidebar.TABS).flatMap(([k, v]) =>
            k === 'placeables'
                ? [
                      [k, v],
                      [TAB, { tooltip: 'Placeable Groups', icon: 'fa-solid fa-object-group' }],
                  ]
                : [[k, v]],
        ),
    );

    // Document changes arrive through scene.apps
    const refresh = foundry.utils.debounce(() => ui[TAB]?.render(), 50);
    Hooks.on('canvasReady', refresh);
    for (const documentName of SUPPORTED_PLACEABLES) {
        Hooks.on(`control${documentName}`, refresh);
        Hooks.on(`hover${documentName}`, (object, hover) => ui[TAB]?.hoverEntry(object, hover));
    }
}
