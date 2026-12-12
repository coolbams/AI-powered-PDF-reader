import { useState } from "react";
import AccountSettingsDialog from "./components/AccountSettingsDialog";
import AuthGate from "./components/AuthGate";
import Header from "./components/Header";
import ThreeBodiedPane from "./components/ThreeBodiedPane";

// Dashboard owns the authenticated session's activeDoc and settingsOpen state
// so switching users or signing out cleanly resets all UI state.
function Dashboard({ user, onSignOut, onAccountDeleted }) {
  const [activeDoc, setActiveDoc] = useState(null);
  const [settingsOpen, setSettingsOpen] = useState(false);

  return (
    <div className="h-dvh flex flex-col px-3 sm:px-5 min-[1101px]:px-8 bg-[#0E0E0E] overflow-hidden">
      {/* Header sits at the top of the page */}
      <Header
        activeDoc={activeDoc}
        user={user}
        onOpenSettings={() => setSettingsOpen(true)}
        onSignOut={onSignOut}
      />

      {/* Main dashboard layout: upload sidebar + PDF viewer + chatbot */}
      <ThreeBodiedPane activeDoc={activeDoc} onSelectDoc={setActiveDoc} />

      <AccountSettingsDialog
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        user={user}
        onAccountDeleted={onAccountDeleted}
      />
    </div>
  );
}

// This is the top-level app component.
// It is the root of the React frontend and gates access behind AuthGate.
export default function App() {
  return (
    <AuthGate>
      {({ user, onSignOut, onAccountDeleted }) => (
        <Dashboard
          key={user?.id || "authenticated"}
          user={user}
          onSignOut={onSignOut}
          onAccountDeleted={onAccountDeleted}
        />
      )}
    </AuthGate>
  );
}
