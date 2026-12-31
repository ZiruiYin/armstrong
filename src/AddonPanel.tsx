import { AddonPicker } from './AddonPicker';
import { isOn, type Project, type Tab } from './model';
import { addPluginFolder, dropPluginFolder, hasOldSkills, liveIn, restartTab, saveSelection, showPanel, statusOfTab, tick, undoTicks, type State } from './store';
import { Icon } from './ui';

/** Left: the plugins, MCP servers and skills of the open session. */
export function AddonPanel({ s, project, tab }: { s: State; project: Project; tab: Tab | undefined }) {
  if (!s.saved.panels.left) {
    return (
      <button className="rail" aria-label="Show plugins, MCP servers and skills" onClick={() => showPanel('left', true)}>
        <Icon name="panelLeft" /> <span>Plugins, MCP servers and skills</span>
      </button>
    );
  }
  const ticks = tab && s.ticks[tab.id];
  const saved = tab && s.saved.sessions[tab.sessionId]?.addons;
  const queued = !!tab && s.queued.includes(tab.id);
  const live = !!tab && !!liveIn(s, tab.id);
  const busy = !!tab && ['working', 'waiting'].includes(statusOfTab(s, tab));
  const oldSkills = !!tab && hasOldSkills(s, tab.id);
  // With /background, Claude leaves the tab and works on. Starting it here again would cut that off.
  const leftClaude = !!tab && !busy && s.prompts.includes(tab.id) && s.runs[tab.id]?.state === 'open' && s.claudeFound;

  return (
    <aside className="panel addon-panel" aria-label="Plugins, MCP servers and skills">
      <header className="panel-head">
        <h2>This session</h2>
        <button className="icon-btn" aria-label="Collapse plugins, MCP servers and skills" title="Collapse" onClick={() => showPanel('left', false)}><Icon name="panelLeft" /></button>
      </header>
      {tab ? (
        <AddonPicker
          all={s.addons[project.id]}
          isOn={(kind, a) => isOn(a, kind, ticks, saved)}
          isChanged={(kind, a) => ticks?.[kind][a.key] !== undefined}
          onToggle={(kind, a, on) => tick(tab, kind, a, on)}
          onAddFolder={() => void addPluginFolder().then((a) => a && tick(tab, 'folders', a, true))}
          onDropFolder={dropPluginFolder}
        />
      ) : (
        <p className="folder-empty">Open a session to choose its plugins, MCP servers and skills.</p>
      )}
      {tab && (ticks || oldSkills) && (
        <footer className="panel-foot">
          {oldSkills && <p>The global skills folder has changed.</p>}
          <p>{queued ? 'Restarts by itself when Claude has finished.' : busy ? 'Claude is working. This waits for the reply to finish, then restarts the session.' : live ? 'Restarts this session. The conversation stays.' : 'Used the next time Claude starts here.'}</p>
          {!queued && <button className="btn primary" onClick={() => void saveSelection(tab)}>{ticks ? 'Save Selection' : 'Restart session'}</button>}
          {ticks && <button className="btn" onClick={() => undoTicks(tab.id)}>Undo</button>}
        </footer>
      )}
      {tab && !ticks && leftClaude && <StartClaude tabId={tab.id} />}
    </aside>
  );
}

function StartClaude({ tabId }: { tabId: string }) {
  return (
    <footer className="panel-foot late">
      <p>Claude is not running in this tab.</p>
      <button className="btn" onClick={() => void restartTab(tabId)}>Start Claude</button>
    </footer>
  );
}
