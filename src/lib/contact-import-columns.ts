// Columns of the client contacts import sheet, shared by the template and the importer. Headers are matched
// loosely (case, spaces and punctuation ignored).

export type ContactField = "client" | "businessUnit" | "name" | "designation" | "email" | "phone" | "primary" | "owner" | "shared";

export const CONTACT_IMPORT_COLUMNS: { key: ContactField; header: string; aliases: string[]; width: number; max?: number; help: string }[] = [
  { key: "client", header: "Client *", aliases: ["client", "clientname", "clientcode", "company", "companyname"], width: 30, help: "Client code (e.g. CL-ENG-0012) or exact client name. Required." },
  {
    key: "businessUnit",
    header: "Business unit",
    aliases: ["businessunit", "unit", "bu"],
    width: 22,
    help: "Only needed when the same client name exists in more than one of your units.",
  },
  { key: "name", header: "Name *", aliases: ["name", "contactname", "contact", "fullname", "contactperson"], width: 26, max: 100, help: "The contact's full name. Required." },
  { key: "designation", header: "Designation", aliases: ["designation", "title", "jobtitle", "position", "role"], width: 22, max: 100, help: "" },
  { key: "email", header: "Email", aliases: ["email", "emailaddress", "mail"], width: 28, max: 150, help: "A contact with the same email at the client is updated, not added twice." },
  { key: "phone", header: "Phone", aliases: ["phone", "mobile", "phonenumber", "telephone", "contactnumber"], width: 18, max: 30, help: "" },
  { key: "primary", header: "Primary", aliases: ["primary", "primarycontact", "isprimary"], width: 10, help: "Yes = the client's primary contact (replaces the current one)." },
  {
    key: "owner",
    header: "Owner",
    aliases: ["owner", "contactowner", "addedby", "ownedby"],
    width: 26,
    help: "The user the contact belongs to: email, username or full name. They must be able to open the client. Empty = you.",
  },
  {
    key: "shared",
    header: "Shared",
    aliases: ["shared", "visibility", "sharewithall"],
    width: 10,
    help: "Yes = everyone who can see the client sees the contact. Empty or No = private: only its owner and Super Admins.",
  },
];
