import { useEffect, useState } from "react";
import LandingPage from "./pages/LandingPage";
import LoginPage from "./pages/LoginPage";
import RegisterPage from "./pages/RegisterPage";
import ChatPage, { clearDrafts } from "./pages/ChatPage";
import SettingsPage from "./pages/SettingsPage";
import CallOverlay from "./components/CallOverlay";
import { getToken } from "./api";
import { hangUp } from "./call";
import { clearPackets } from "./packets";
import { openChat, setChatVisible, start, stop } from "./store";
import { clearUploads } from "./uploads";

// App is the main component that controls which page is shown
// We use a simple state variable called "currentPage" instead of a router
function App() {
  // If a token is already saved (page reload), skip straight to chat
  const [currentPage, setCurrentPage] = useState(getToken() ? "chat" : "landing");
  const signedIn = currentPage === "chat" || currentPage === "settings";

  // This function is passed to child components so they can change pages
  const navigate = (page) => {
    setCurrentPage(page);
  };

  // Messages, notifications and calls keep arriving on every page after signing in.
  useEffect(() => {
    if (!signedIn) return;
    start(() => navigate("landing"));
    const stopListening = window.desktop?.onOpenChat((chat) => { // a notification was clicked
      navigate("chat");
      openChat(chat);
    });
    return () => {
      stopListening?.();
      hangUp();
      clearUploads();
      clearDrafts();
      clearPackets();
      stop();
    };
  }, [signedIn]);
  useEffect(() => setChatVisible(currentPage === "chat"), [currentPage]);

  return (
    <div>
      {/* Show the correct page based on currentPage value */}
      {currentPage === "landing" && <LandingPage navigate={navigate} />}
      {currentPage === "login" && <LoginPage navigate={navigate} />}
      {currentPage === "register" && <RegisterPage navigate={navigate} />}
      {currentPage === "chat" && <ChatPage navigate={navigate} />}
      {currentPage === "settings" && <SettingsPage navigate={navigate} />}
      {signedIn && <CallOverlay />}
    </div>
  );
}

export default App;
