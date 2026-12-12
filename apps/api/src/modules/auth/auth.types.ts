export type AuthenticatedUser = {
  id: string;
  role: "USER" | "ADMIN";
};

export type PublicUser = {
  id: string;
  name: string;
  email: string;
  phoneNumber: string | null;
  role: "USER" | "ADMIN";
};
