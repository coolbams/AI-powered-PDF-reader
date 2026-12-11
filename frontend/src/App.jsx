import { useState } from "react";
import AccountSettingsDialog from "./components/AccountSettingsDialog";
import AuthGate from "./components/AuthGate";
import Header from "./components/Header";
import ThreeBodiedPane from "./components/ThreeBodiedPane";

// This is the top-level app component.
// It is the root of the React frontend and owns the selected document state.
export default function App() {
  const [activeDoc, setActiveDoc] = useState(null);
  const [settingsOpen, setSettingsOpen] = useState(false);

  return (
    <AuthGate>
      {({ user, onSignOut, onAccountDeleted }) => (
        <div className="h-screen flex flex-col px-8 bg-[#0E0E0E] overflow-hidden">
          {/* Header sits at the top of the page */}
          <Header
            activeDoc={activeDoc}
            user={user}
            onOpenSettings={() => setSettingsOpen(true)}
            onSignOut={() => {
              setSettingsOpen(false);
              setActiveDoc(null);
              return onSignOut();
            }}
          />

          {/* Main dashboard layout: upload sidebar + PDF viewer + chatbot */}
          <ThreeBodiedPane activeDoc={activeDoc} onSelectDoc={setActiveDoc} />

          <AccountSettingsDialog
            open={settingsOpen}
            onOpenChange={setSettingsOpen}
            user={user}
            onAccountDeleted={() => {
              setSettingsOpen(false);
              setActiveDoc(null);
              return onAccountDeleted();
            }}
          />
        </div>
      )}
    </AuthGate>
  );
}
