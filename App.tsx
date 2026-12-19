import React, { Component, useCallback, useEffect, useState, type ReactNode } from 'react';
import { onAuthStateChanged, signOut } from 'firebase/auth';
import { limit, orderBy } from 'firebase/firestore';
import {
  BarChart3,
  Boxes,
  FileText,
  LayoutDashboard,
  LogOut,
  Menu,
  PackageCheck,
  Receipt,
  Settings,
  ShoppingBag,
  Truck,
  Users,
  UserCog,
  X,
} from 'lucide-react';
import { auth, isOfflineFirestoreError, reconnectFirestore } from './firebase';
import type {
  AuditLog,
  Category,
  Customer,
  CustomerPayment,
  DeliveryOrder,
  Expense,
  LendingItem,
  LendingTransaction,
  MallSettings,
  Product,
  Purchase,
  ReturnRecord,
  Sale,
  SaleItem,
  StockMovement,
  Supplier,
  UserProfile,
} from './types/pos';
import {
  ensureAdminUserProfile,
  fetchCashierOwnSales,
  fetchCollection,
  fetchMallSettings,
  fetchUserProfile,
  repairCatalogProductImages,
  seedInitialDatabase,
  syncMissingCatalogSeeds,
  syncRbacToServer,
} from './services/posService';
import { BrandLogo } from './components/BrandLogo';
import { LoginScreen } from './components/LoginScreen';
import { PosTerminal } from './components/PosTerminal';
import { AdminDashboard } from './components/AdminDashboard';
import { CatalogManager } from './components/CatalogManager';
import { InventoryPurchases } from './components/InventoryPurchases';
import { CustomersUdhaar } from './components/CustomersUdhaar';
import { ItemLendingModule } from './components/ItemLendingModule';
import { SalesReturnsModule } from './components/SalesReturnsModule';
import {
  EmployeesManager,
  ReportsAnalytics,
  SystemSettings,
} from './components/EmployeesSettingsReports';
import { OrderDeliveryStore } from './components/OrderDeliveryStore';
import { BillingQuickPopup } from './components/BillingQuickPopup';
import { extractDateKey, roundMoney } from './utils/posCalculations';
import type { UserRole } from './types/pos';
import { buildDemoWorkspaceData, createDemoUserProfile } from './data/demoShowcase';
import { isReadOnlyDemoUser, READ_ONLY_DEMO_NOTICE } from './utils/demoGuard';
import { Eye } from 'lucide-react';

class ErrorBoundary extends Component<{ children: ReactNode }, { hasError: boolean; message: string }> {
  constructor(props: { children: ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }
  static getDerivedStateFromError(error: Error) {
    return { hasError: true, message: error.message };
  }
  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#F8F6F0] flex items-center justify-center p-6">
          <div className="max-w-lg w-full bg-white border border-red-200 rounded-xl p-6 space-y-3">
            <h2 className="font-display text-xl font-bold text-red-800">System Error</h2>
            <p className="text-sm text-[#5C584F] break-words">{this.state.message}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="rounded-lg bg-[#111111] px-4 py-2 text-xs font-semibold text-[#D4AF37]"
            >
              Reload Application
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

const DEFAULT_SETTINGS: MallSettings = {
  id: 'mall',
  mallName: 'BAGHA BACHAT MALL',
  address: 'Main Commercial Boulevard, Lahore, Pakistan',
  contactNumber: '+92 42 35881200',
  currency: 'PKR',
  taxRate: 0,
  lowStockThreshold: 10,
  invoiceFooter: 'Thank You for Shopping at BAGHA BACHAT MALL!',
  authorizedAdminEmails: ['taskeenf978@gmail.com'],
  cashierCanReturn: false,
  cashierCanRecordPayment: true,
};

function PosShell() {
  const [authReady, setAuthReady] = useState(false);
  const [currentUser, setCurrentUser] = useState<UserProfile | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authNonce, setAuthNonce] = useState(0);
  const [activeTab, setActiveTab] = useState<string>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [loadingData, setLoadingData] = useState(false);

  // Operational state from Firestore (or Read-Only Showcase Snapshot)
  const [settings, setSettings] = useState<MallSettings>(DEFAULT_SETTINGS);
  const [categories, setCategories] = useState<Category[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [sales, setSales] = useState<Sale[]>([]);
  const [saleItems, setSaleItems] = useState<SaleItem[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [payments, setPayments] = useState<CustomerPayment[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [purchases, setPurchases] = useState<Purchase[]>([]);
  const [movements, setMovements] = useState<StockMovement[]>([]);
  const [returns, setReturns] = useState<ReturnRecord[]>([]);
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [lendingItems, setLendingItems] = useState<LendingItem[]>([]);
  const [lendingTxs, setLendingTxs] = useState<LendingTransaction[]>([]);
  const [deliveryOrders, setDeliveryOrders] = useState<DeliveryOrder[]>([]);

  const loadWorkspaceData = useCallback(async (profile: UserProfile) => {
    if (isReadOnlyDemoUser(profile)) {
      return;
    }
    setLoadingData(true);
    try {
      const mallSettings = await fetchMallSettings();
      setSettings(mallSettings);

      if (profile.role === 'admin') {
        await seedInitialDatabase(profile);
        const [
          cats,
          prods,
          sls,
          sItems,
          custs,
          pays,
          sups,
          purs,
          movs,
          rets,
          exps,
          usrs,
          auds,
          lItems,
          lTxs,
          dOrders,
        ] = await Promise.all([
          fetchCollection<Category>('categories', [orderBy('sortOrder', 'asc'), limit(100)]),
          fetchCollection<Product>('products', [limit(500)]),
          fetchCollection<Sale>('sales', [orderBy('createdAt', 'desc'), limit(200)]),
          fetchCollection<SaleItem>('sale_items', [limit(400)]),
          fetchCollection<Customer>('customers', [limit(200)]),
          fetchCollection<CustomerPayment>('customer_payments', [orderBy('createdAt', 'desc'), limit(200)]),
          fetchCollection<Supplier>('suppliers', [limit(100)]),
          fetchCollection<Purchase>('purchases', [orderBy('createdAt', 'desc'), limit(200)]),
          fetchCollection<StockMovement>('stock_movements', [orderBy('createdAt', 'desc'), limit(200)]),
          fetchCollection<ReturnRecord>('returns', [orderBy('createdAt', 'desc'), limit(200)]),
          fetchCollection<Expense>('expenses', [orderBy('createdAt', 'desc'), limit(200)]),
          fetchCollection<UserProfile>('users', [limit(100)]),
          fetchCollection<AuditLog>('audit_logs', [orderBy('createdAt', 'desc'), limit(100)]),
          fetchCollection<LendingItem>('lending_items', [limit(100)]),
          fetchCollection<LendingTransaction>('lending_transactions', [orderBy('createdAt', 'desc'), limit(200)]),
          fetchCollection<DeliveryOrder>('delivery_orders', [orderBy('createdAt', 'desc'), limit(200)]),
        ]);
        const seedSyncResult = await syncMissingCatalogSeeds(cats, prods, profile).catch(() => ({
          addedCats: 0,
          addedProds: 0,
        }));
        const latestCats =
          seedSyncResult.addedCats > 0
            ? await fetchCollection<Category>('categories', [orderBy('sortOrder', 'asc'), limit(100)])
            : cats;
        const latestProds =
          seedSyncResult.addedProds > 0
            ? await fetchCollection<Product>('products', [limit(500)])
            : prods;
        const repairedCount = await repairCatalogProductImages(latestProds, profile).catch(() => 0);
        const syncedProds =
          repairedCount > 0 ? await fetchCollection<Product>('products', [limit(500)]) : latestProds;
        setCategories(latestCats);
        setProducts(syncedProds);
        setSales(sls);
        setSaleItems(sItems);
        setCustomers(custs);
        setPayments(pays);
        setSuppliers(sups);
        setPurchases(purs);
        setMovements(movs);
        setReturns(rets);
        setExpenses(exps);
        setUsers(usrs);
        setAuditLogs(auds);
        setLendingItems(lItems);
        setLendingTxs(lTxs);
        setDeliveryOrders(dOrders);
        await syncRbacToServer(mallSettings.authorizedAdminEmails, usrs);
      } else {
        // Cashier workspace: strict least-privilege data load
        const [cats, prods, custs, ownSales, lItems, dOrders] = await Promise.all([
          fetchCollection<Category>('categories', [orderBy('sortOrder', 'asc'), limit(100)]),
          fetchCollection<Product>('products', [limit(500)]),
          fetchCollection<Customer>('customers', [limit(200)]),
          fetchCashierOwnSales(profile.uid),
          fetchCollection<LendingItem>('lending_items', [limit(100)]),
          fetchCollection<DeliveryOrder>('delivery_orders', [orderBy('createdAt', 'desc'), limit(200)]),
        ]);
        setCategories(cats);
        setProducts(prods);
        setCustomers(custs);
        setSales(ownSales);
        setLendingItems(lItems);
        setDeliveryOrders(dOrders);
      }
    } finally {
      setLoadingData(false);
    }
  }, []);

  const handleDemoLogin = useCallback((role: UserRole) => {
    const demoProfile = createDemoUserProfile(role);
    const snapshot = buildDemoWorkspaceData();
    setSettings(snapshot.settings);
    setCategories(snapshot.categories);
    setProducts(snapshot.products);
    setCustomers(snapshot.customers);
    setSuppliers(snapshot.suppliers);
    setPurchases(snapshot.purchases);
    setPayments(snapshot.payments);
    setMovements(snapshot.movements);
    setReturns(snapshot.returns);
    setExpenses(snapshot.expenses);
    setUsers(snapshot.users);
    setAuditLogs(snapshot.auditLogs);
    setLendingItems(snapshot.lendingItems);
    setLendingTxs(snapshot.lendingTxs);
    setDeliveryOrders(snapshot.deliveryOrders);
    if (role === 'cashier') {
      const cashierSales = snapshot.sales.filter((s) => s.cashierId === demoProfile.uid);
      const cashierSaleIds = new Set(cashierSales.map((s) => s.id));
      setSales(cashierSales);
      setSaleItems(snapshot.saleItems.filter((item) => cashierSaleIds.has(item.saleId)));
    } else {
      setSales(snapshot.sales);
      setSaleItems(snapshot.saleItems);
    }
    setAuthError(null);
    setCurrentUser(demoProfile);
    setActiveTab(role === 'admin' ? 'dashboard' : 'pos');
    setAuthReady(true);
  }, []);

  const bootstrapUserSession = useCallback(async (fbUser: NonNullable<typeof auth.currentUser>) => {
    try {
      const email = (fbUser.email || '').toLowerCase();
      const mallSettings = await fetchMallSettings();
      const isAllowedAdminEmail =
        fbUser.emailVerified &&
        (email === 'taskeenf978@gmail.com' ||
          mallSettings.authorizedAdminEmails.some((e) => e.toLowerCase() === email));

      let profile: UserProfile | null = null;
      if (isAllowedAdminEmail) {
        profile = await ensureAdminUserProfile(
          fbUser.uid,
          email,
          fbUser.displayName || 'BAGHA BACHAT MALL Admin'
        );
      } else {
        profile = await fetchUserProfile(fbUser.uid);
      }

      if (!profile || !profile.active) {
        await signOut(auth);
        setCurrentUser(null);
        setAuthError(
          profile && !profile.active
            ? 'This cashier account has been deactivated by the administrator.'
            : 'Access denied. Your email is not authorized for BAGHA BACHAT MALL POS.'
        );
        setAuthReady(true);
        return;
      }

      setCurrentUser(profile);
      setActiveTab(profile.role === 'admin' ? 'dashboard' : 'pos');
      setAuthError(null);
      setAuthReady(true);
      await loadWorkspaceData(profile);
    } catch (err) {
      if (isOfflineFirestoreError(err)) {
        setAuthError('Unable to reach Cloud Firestore. Please check your internet connection and click Retry Connection.');
      } else {
        setAuthError(err instanceof Error ? err.message : 'Failed to verify user permissions.');
      }
      setCurrentUser(null);
      setAuthReady(true);
    }
  }, [loadWorkspaceData]);

  useEffect(() => {
    let settled = false;
    const fallbackTimer = window.setTimeout(() => {
      if (!settled) {
        settled = true;
        setAuthReady(true);
      }
    }, 3000);

    const unsubscribe = onAuthStateChanged(
      auth,
      async (fbUser) => {
        settled = true;
        window.clearTimeout(fallbackTimer);
        if (!fbUser) {
          setCurrentUser((prev) => (isReadOnlyDemoUser(prev) ? prev : null));
          setAuthReady(true);
          return;
        }
        await bootstrapUserSession(fbUser);
      },
      () => {
        settled = true;
        window.clearTimeout(fallbackTimer);
        setCurrentUser((prev) => (isReadOnlyDemoUser(prev) ? prev : null));
        setAuthReady(true);
      }
    );

    return () => {
      window.clearTimeout(fallbackTimer);
      unsubscribe();
    };
  }, [bootstrapUserSession, authNonce]);

  const handleRetryConnection = useCallback(async () => {
    setAuthError(null);
    await reconnectFirestore();
    if (auth.currentUser) {
      setAuthReady(false);
      await bootstrapUserSession(auth.currentUser);
    } else {
      setAuthNonce((n) => n + 1);
    }
  }, [bootstrapUserSession]);

  const handleLogout = async () => {
    if (isReadOnlyDemoUser(currentUser)) {
      setCurrentUser(null);
      return;
    }
    await signOut(auth);
    setCurrentUser(null);
  };

  if (!authReady) {
    return (
      <div className="min-h-screen bg-[#111111] text-[#D4AF37] flex flex-col items-center justify-center gap-4">
        <BrandLogo variant="dark" />
        <div className="text-sm text-[#C9C4B8]">Initializing BAGHA BACHAT MALL POS...</div>
      </div>
    );
  }

  if (!currentUser) {
    return (
      <LoginScreen
        authError={authError}
        onClearError={() => setAuthError(null)}
        onRetryConnection={handleRetryConnection}
        onDemoLogin={handleDemoLogin}
      />
    );
  }

  const isAdmin = currentUser.role === 'admin';
  const isReadOnlyDemo = isReadOnlyDemoUser(currentUser);

  const navItems = isAdmin
    ? [
        { id: 'dashboard', label: 'Admin Dashboard', icon: LayoutDashboard },
        { id: 'pos', label: 'POS Terminal', icon: ShoppingBag },
        { id: 'store', label: 'Order & Delivery', icon: Truck },
        { id: 'catalog', label: 'Products & Categories', icon: Boxes },
        { id: 'inventory', label: 'Inventory & Purchases', icon: FileText },
        { id: 'customers', label: 'Customers & Udhaar', icon: Users },
        { id: 'lending', label: 'Item Lending & Returns', icon: PackageCheck },
        { id: 'sales', label: 'Sales & Returns', icon: Receipt },
        { id: 'employees', label: 'Employees & Audit', icon: UserCog },
        { id: 'reports', label: 'Reports & P&L', icon: BarChart3 },
        { id: 'settings', label: 'System Settings', icon: Settings },
      ]
    : [
        { id: 'pos', label: 'Cashier POS Desk', icon: ShoppingBag },
        { id: 'store', label: 'Order & Delivery', icon: Truck },
        { id: 'sales', label: 'My Sales & Invoices', icon: Receipt },
        ...(currentUser.canRecordPayments
          ? [{ id: 'customers', label: 'Customer Udhaar', icon: Users }]
          : []),
      ];

  // Backend & role guard: prevent Cashier from rendering any Admin-only tab
  const effectiveTab = navItems.some((item) => item.id === activeTab)
    ? activeTab
    : navItems[0].id;

  const activeTitle = navItems.find((n) => n.id === effectiveTab)?.label || 'POS';

  return (
    <div className="min-h-screen bg-[#F8F6F0] text-[#1C1C1C] flex">
      {/* Matte Black Sidebar */}
      <aside
        className={`no-print fixed inset-y-0 left-0 z-40 w-64 bg-[#111111] text-[#F8F6F0] border-r border-[#D4AF37]/20 flex flex-col justify-between transition-transform duration-200 lg:static lg:translate-x-0 ${
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div>
          <div className="flex items-center justify-between px-5 py-5 border-b border-white/10">
            <BrandLogo variant="dark" />
            <button
              type="button"
              onClick={() => setMobileMenuOpen(false)}
              aria-label="Close navigation menu"
              className="lg:hidden text-[#C9C4B8] p-1"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          <nav aria-label="Main navigation" className="p-3 space-y-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              const isActive = effectiveTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setActiveTab(item.id);
                    setMobileMenuOpen(false);
                  }}
                  className={`w-full flex items-center gap-3 rounded-lg px-3.5 py-2.5 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                    isActive
                      ? 'bg-[#D4AF37] text-[#111111]'
                      : 'text-[#D6D1C4] hover:bg-white/10 hover:text-white'
                  }`}
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        <div className="border-t border-white/10 p-4 space-y-3">
          <div className="text-xs">
            <div className="font-semibold text-[#F8F6F0] truncate">{currentUser.fullName}</div>
            <div className="text-[#D4AF37] uppercase tracking-wider text-[10px] font-bold mt-0.5">
              {currentUser.role === 'admin' ? 'Administrator' : 'Cashier'}
              {isReadOnlyDemo ? ' · Read-Only' : ''}
            </div>
          </div>
          <button
            type="button"
            onClick={handleLogout}
            className="w-full inline-flex items-center justify-center gap-2 rounded-lg border border-[#D4AF37]/40 px-3 py-2 text-xs font-semibold text-[#D4AF37] hover:bg-[#D4AF37] hover:text-[#111111] transition-colors cursor-pointer"
          >
            <LogOut className="h-3.5 w-3.5" />
            <span>{isReadOnlyDemo ? 'Exit Preview' : 'Sign Out'}</span>
          </button>
        </div>
      </aside>

      {/* Main Content Workspace */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="no-print bg-white border-b border-[#E5DFD0] px-6 py-4 flex items-center justify-between gap-8">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden rounded-lg border border-[#D8D2C3] p-2"
            >
              <Menu className="h-4 w-4" />
            </button>
            <h1 className="font-display text-xl font-bold text-[#111111] truncate">{activeTitle}</h1>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {loadingData && <span className="text-xs text-[#6E685B]">Syncing...</span>}
            {effectiveTab !== 'pos' && (
              <button
                type="button"
                onClick={() => setActiveTab('pos')}
                className="rounded-lg bg-[#111111] px-4 py-2 text-xs font-semibold text-[#D4AF37] hover:bg-[#222222] whitespace-nowrap shrink-0 cursor-pointer"
              >
                Open POS Desk
              </button>
            )}
          </div>
        </header>

        {isReadOnlyDemo && (
          <div
            role="status"
            className="no-print bg-[#111111] text-[#F8F6F0] border-b border-[#D4AF37]/40 px-6 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs"
          >
            <div className="flex items-center gap-2 text-[#E5E0D4]">
              <Eye className="h-4 w-4 text-[#D4AF37] shrink-0" />
              <span>{READ_ONLY_DEMO_NOTICE}</span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => handleDemoLogin(isAdmin ? 'cashier' : 'admin')}
                className="rounded-md bg-[#D4AF37] px-3 py-1 font-semibold text-[#111111] hover:bg-[#E5C45A] transition-colors cursor-pointer whitespace-nowrap"
              >
                {isAdmin ? 'Switch to Cashier View' : 'Switch to Admin View'}
              </button>
              <button
                type="button"
                onClick={handleLogout}
                className="rounded-md border border-white/25 px-3 py-1 font-semibold text-[#F8F6F0] hover:bg-white/10 transition-colors cursor-pointer whitespace-nowrap"
              >
                Switch Account
              </button>
            </div>
          </div>
        )}

        <main className="flex-1 p-5 lg:p-7 pb-24 max-w-[1440px] w-full mx-auto">
          {effectiveTab === 'dashboard' && isAdmin && (
            <AdminDashboard
              sales={sales}
              saleItems={saleItems}
              purchases={purchases}
              products={products}
              categories={categories}
              customers={customers}
              expenses={expenses}
              deliveryOrders={deliveryOrders}
              settings={settings}
              onNavigate={setActiveTab}
            />
          )}

          {effectiveTab === 'pos' && (
            <PosTerminal
              products={products}
              categories={categories}
              customers={customers}
              settings={settings}
              currentUser={currentUser}
              onRefreshData={() => loadWorkspaceData(currentUser)}
            />
          )}

          {effectiveTab === 'store' && (
            <OrderDeliveryStore
              products={products}
              categories={categories}
              customers={customers}
              deliveryOrders={deliveryOrders}
              settings={settings}
              currentUser={currentUser}
              onRefreshData={() => loadWorkspaceData(currentUser)}
            />
          )}

          {effectiveTab === 'catalog' && isAdmin && (
            <CatalogManager
              products={products}
              categories={categories}
              settings={settings}
              currentUser={currentUser}
              onRefreshData={() => loadWorkspaceData(currentUser)}
            />
          )}

          {effectiveTab === 'inventory' && isAdmin && (
            <InventoryPurchases
              products={products}
              suppliers={suppliers}
              purchases={purchases}
              movements={movements}
              settings={settings}
              currentUser={currentUser}
              onRefreshData={() => loadWorkspaceData(currentUser)}
            />
          )}

          {effectiveTab === 'customers' && (isAdmin || currentUser.canRecordPayments) && (
            <CustomersUdhaar
              customers={customers}
              sales={sales}
              payments={payments}
              lendingTxs={lendingTxs}
              returns={returns}
              settings={settings}
              currentUser={currentUser}
              onRefreshData={() => loadWorkspaceData(currentUser)}
            />
          )}

          {effectiveTab === 'lending' && isAdmin && (
            <ItemLendingModule
              customers={customers}
              lendingItems={lendingItems}
              lendingTxs={lendingTxs}
              settings={settings}
              currentUser={currentUser}
              onRefreshData={() => loadWorkspaceData(currentUser)}
            />
          )}

          {effectiveTab === 'sales' && (
            <SalesReturnsModule
              sales={sales}
              saleItems={saleItems}
              products={products}
              returns={returns}
              settings={settings}
              currentUser={currentUser}
              onRefreshData={() => loadWorkspaceData(currentUser)}
            />
          )}

          {effectiveTab === 'employees' && isAdmin && (
            <EmployeesManager
              users={users}
              sales={sales}
              auditLogs={auditLogs}
              settings={settings}
              currentUser={currentUser}
              onRefreshData={() => loadWorkspaceData(currentUser)}
            />
          )}

          {effectiveTab === 'reports' && isAdmin && (
            <ReportsAnalytics
              sales={sales}
              saleItems={saleItems}
              products={products}
              purchases={purchases}
              expenses={expenses}
              customers={customers}
              returns={returns}
              lendingTxs={lendingTxs}
              settings={settings}
              currentUser={currentUser}
              onRefreshData={() => loadWorkspaceData(currentUser)}
            />
          )}

          {effectiveTab === 'settings' && isAdmin && (
            <SystemSettings
              settings={settings}
              users={users}
              currentUser={currentUser}
              onRefreshData={() => loadWorkspaceData(currentUser)}
            />
          )}
        </main>
      </div>

      {/* Persistent Floating Billing Launcher Across All Screens */}
      <BillingQuickPopup
        activeTab={effectiveTab}
        todaysSalesTotal={roundMoney(
          sales
            .filter((s) => extractDateKey(s.createdAt) === new Date().toISOString().slice(0, 10))
            .reduce((sum, s) => sum + s.grandTotal, 0)
        )}
        todaysOrdersCount={
          sales.filter((s) => extractDateKey(s.createdAt) === new Date().toISOString().slice(0, 10))
            .length
        }
        currency={settings.currency}
        onOpenBilling={() => {
          setActiveTab('pos');
          setMobileMenuOpen(false);
        }}
      />
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <PosShell />
    </ErrorBoundary>
  );
}
