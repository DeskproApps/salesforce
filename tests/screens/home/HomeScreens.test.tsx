import { lightTheme, ThemeProvider } from "@deskpro/deskpro-ui";
import { cleanup, render, waitFor } from "@testing-library/react";
import * as React from "react";
import { QueryClient, QueryClientProvider } from "react-query";
import { MemoryRouter } from "react-router-dom";
import * as APIFn from "../../../src/api/api";
import { Account, Contact, Lead } from "../../../src/api/types";
import defaultAccountLayout from "../../../src/resources/default_layout/account.json";
import defaultContactLayout from "../../../src/resources/default_layout/contact.json";
import defaultLeadLayout from "../../../src/resources/default_layout/lead.json";
import { AccountScreen } from "../../../src/screens/home/Account/AccountScreen";
import { ContactScreen } from "../../../src/screens/home/Contact/ContactScreen";
import { LeadScreen } from "../../../src/screens/home/Lead/LeadScreen";
import { query } from "../../../src/query";
import { Settings } from "../../../src/types";

let mockSettings: Settings = {};

jest.mock("@deskpro/app-sdk", () => ({
  ...jest.requireActual("@deskpro/app-sdk"),
  useDeskproAppClient: () => ({ client: {} }),
  useDeskproAppTheme: () => ({ theme: jest.requireActual("../../mocks").theme }),
  useDeskproLatestAppContext: () => ({ context: { settings: mockSettings } }),
}));

jest.mock("../../../src/hooks/hooks.ts", () =>
  jest.requireActual("../../../src/hooks/hooks.ts")
);

jest.mock("../../../src/api/api", () => ({
  ...jest.requireActual("../../../src/api/api"),
  getAllChildrenFromSobject: jest.fn(),
  getObjectMeta: jest.fn().mockResolvedValue({ fields: [] }),
}));

const withoutLinkedObjects = <T extends { home: object }>(layout: T): string =>
  JSON.stringify({
    ...layout,
    home: { ...layout.home, objects_order: [] },
  });

const audit = {
  CreatedDate: "2026-01-01T00:00:00.000+0000",
  CreatedById: "005000000000001",
  LastModifiedDate: "2026-01-01T00:00:00.000+0000",
  LastModifiedById: "005000000000001",
  SystemModstamp: "2026-01-01T00:00:00.000+0000",
  LastViewedDate: "2026-01-01T00:00:00.000+0000",
  LastReferencedDate: "2026-01-01T00:00:00.000+0000",
  CleanStatus: "Pending",
};

const lead = {
  ...audit,
  attributes: { type: "Lead", url: "/services/data/v57.0/sobjects/Lead/00Q1" },
  Id: "00Q000000000001",
  IsDeleted: false,
  FirstName: "Lena",
  LastName: "Leadington",
  Salutation: "Ms.",
  Company: "Lead Co",
  Email: "lena@example.com",
  OwnerId: "005000000000001",
  IsConverted: false,
  IsUnreadByOwner: false,
} satisfies Lead;

const contact = {
  ...audit,
  attributes: {
    type: "Contact",
    url: "/services/data/v57.0/sobjects/Contact/0031",
  },
  Id: "003000000000001",
  IsDeleted: false,
  FirstName: "Cora",
  LastName: "Contactson",
  Name: "Cora Contactson",
  Salutation: "Ms.",
  OwnerId: "005000000000001",
  IsEmailBounced: false,
} satisfies Contact;

const account = {
  ...audit,
  attributes: {
    type: "Account",
    url: "/services/data/v57.0/sobjects/Account/0011",
  },
  Id: "001000000000001",
  IsDeleted: false,
  Name: "Acme Holdings",
  ShippingAddress: {},
} satisfies Account;

const renderScreen = (screen: React.ReactElement) =>
  render(
    <QueryClientProvider
      client={
        new QueryClient({
          defaultOptions: {
            queries: { ...query.getDefaultOptions().queries, retry: false },
          },
        })
      }
    >
      <ThemeProvider theme={lightTheme}>
        <MemoryRouter initialEntries={["/user"]}>
          <React.Suspense fallback={null}>{screen}</React.Suspense>
        </MemoryRouter>
      </ThemeProvider>
    </QueryClientProvider>
  );

describe("Home screens", () => {
  afterEach(() => {
    cleanup();
    jest.mocked(APIFn.getAllChildrenFromSobject).mockClear();
  });

  test("Lead renders its fields when no linked objects are configured", async () => {
    mockSettings = { mapping_lead: withoutLinkedObjects(defaultLeadLayout) };

    const { findByText, getByText } = renderScreen(<LeadScreen lead={lead} />);

    expect(await findByText("Leadington")).toBeInTheDocument();
    expect(getByText("Lead")).toBeInTheDocument();
    expect(APIFn.getAllChildrenFromSobject).not.toHaveBeenCalled();
  });

  test("Contact renders its fields when no linked objects are configured", async () => {
    mockSettings = {
      mapping_contact: withoutLinkedObjects(defaultContactLayout),
    };

    const { findByText } = renderScreen(<ContactScreen contact={contact} />);

    expect(await findByText("Cora Contactson")).toBeInTheDocument();
    expect(APIFn.getAllChildrenFromSobject).not.toHaveBeenCalled();
  });

  test("Account renders its fields when no linked objects are configured", async () => {
    mockSettings = {
      mapping_account: withoutLinkedObjects(defaultAccountLayout),
    };

    const { findByText } = renderScreen(<AccountScreen account={account} />);

    expect(await findByText("Acme Holdings")).toBeInTheDocument();
    expect(APIFn.getAllChildrenFromSobject).not.toHaveBeenCalled();
  });

  test("Lead still fetches and renders linked objects when they are configured", async () => {
    mockSettings = { mapping_lead: JSON.stringify(defaultLeadLayout) };
    jest.mocked(APIFn.getAllChildrenFromSobject).mockResolvedValue([]);

    const { findByText } = renderScreen(<LeadScreen lead={lead} />);

    expect(await findByText("Leadington")).toBeInTheDocument();
    await waitFor(() =>
      expect(APIFn.getAllChildrenFromSobject).toHaveBeenCalled()
    );
  });
});
