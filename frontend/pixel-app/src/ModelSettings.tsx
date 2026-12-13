import { ModelSettingsForm } from "../../shared/ModelSettingsForm";
import { api, Btn, ErrorNote, Modal } from "./shared";

export function ModelSettings({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  return <Modal title="模型设置" onClose={onClose} className="campus-dialog campus-model-settings campus-dark-panel"
    overlayClassName="campus-top-overlay" dismissOnBackdrop>
    <ModelSettingsForm api={api} Btn={Btn} ErrorNote={ErrorNote} onSaved={onSaved} />
  </Modal>;
}
