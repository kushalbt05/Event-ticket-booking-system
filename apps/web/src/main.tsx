import React from "react";
import { createRoot } from "react-dom/client";
import { AuthenticateWithRedirectCallback, ClerkProvider, useAuth, useClerk, useUser } from "@clerk/react";
import { App } from "./App";
import "./styles.css";

const root = createRoot(document.getElementById("root")!);
const publishableKey = import.meta.env.VITE_CLERK_PUBLISHABLE_KEY;

function ClerkApp() {
  const { isLoaded, isSignedIn, getToken } = useAuth();
  const { signOut, openUserProfile } = useClerk();
  const { user } = useUser();
  if (window.location.pathname === "/sso-callback") {
    return <AuthenticateWithRedirectCallback signInFallbackRedirectUrl="/" signUpFallbackRedirectUrl="/" />;
  }
  return <App clerk={{
    isLoaded,
    isSignedIn: !!isSignedIn,
    getToken,
    signOut,
    openUserProfile: () => openUserProfile(),
    profileName: user?.fullName,
    profileEmail: user?.primaryEmailAddress?.emailAddress,
    profileImage: user?.hasImage ? user.imageUrl : undefined,
  }} />;
}

root.render(<React.StrictMode>{publishableKey
  ? <ClerkProvider publishableKey={publishableKey}><ClerkApp /></ClerkProvider>
  : <App />}
</React.StrictMode>);
