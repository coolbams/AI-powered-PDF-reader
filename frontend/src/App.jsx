import { useState } from "react";
import AuthGate from "./components/AuthGate";
import Header from "./components/Header";
import ThreeBodiedPane from "./components/ThreeBodiedPane";

// This is the top-level app component.
// It is the root of the React frontend and owns the selected document state.
export default function App() {
  const [activeDoc, setActiveDoc] = useState(null);

  return (
    <AuthGate>
      {({ user, onSignOut }) => (
        <div className="h-screen flex flex-col px-8 bg-[#0E0E0E] overflow-hidden">
          {/* Header sits at the top of the page */}
          <Header
            activeDoc={activeDoc}
            user={user}
            onSignOut={() => {
              setActiveDoc(null);
              return onSignOut();
            }}
          />

          {/* Main dashboard layout: upload sidebar + PDF viewer + chatbot */}
          <ThreeBodiedPane activeDoc={activeDoc} onSelectDoc={setActiveDoc} />
        </div>
      )}
    </AuthGate>
  );
}
