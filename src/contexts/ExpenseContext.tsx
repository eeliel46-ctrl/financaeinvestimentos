import { createContext, useContext, useState, useEffect, useRef, ReactNode } from "react";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { Session } from "@supabase/supabase-js";

export interface Expense {
  id: string;
  amount: number;
  description: string;
  category: string;
  date: Date;
  location?: string;
  type: 'receita' | 'despesa';
  user_id?: string;
}

interface ExpenseContextType {
  expenses: Expense[];
  addExpense: (expense: Omit<Expense, 'id'>) => void;
  deleteExpense: (id: string) => void;
  updateExpense: (id: string, expense: Partial<Omit<Expense, 'id'>>) => void;
  getTotalSpent: () => number;
  getTotalIncome: () => number;
  getBalance: () => number;
  getExpensesByCategory: () => Record<string, number>;
  getCurrentMonthExpensesByCategory: () => Record<string, number>;
  getIncomeByCategory: () => Record<string, number>;
  getRecentExpenses: (limit?: number) => Expense[];
  selectedDate: Date;
  setSelectedDate: (date: Date) => void;
  session: Session | null;
  loading: boolean;
  signOut: () => Promise<void>;
  isDemoMode: boolean;
}

const ExpenseContext = createContext<ExpenseContextType | undefined>(undefined);

export const useExpenses = () => {
  const context = useContext(ExpenseContext);
  if (!context) {
    throw new Error('useExpenses deve ser usado dentro de um ExpenseProvider');
  }
  return context;
};

export const ExpenseProvider = ({ children }: { children: ReactNode }) => {
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [selectedDate, setSelectedDate] = useState<Date>(new Date());
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [isDemoMode, setIsDemoMode] = useState(false);

  // ✅ BUG FIX: Use a ref to track whether the initial session has already been
  // handled by onAuthStateChange so the subsequent getSession() call does not
  // trigger a duplicate loadExpenses (race condition).
  const initialSessionHandled = useRef(false);

  useEffect(() => {
    // Check for demo session first
    const demoSession = localStorage.getItem("demo_session");
    if (demoSession) {
      setIsDemoMode(true);
      const fakeSession = {
        user: { id: "demo-user", email: "demo@example.com" }
      } as unknown as Session;
      setSession(fakeSession);
      loadExpenses("demo-user", true);
      return;
    }

    // Subscribe to auth state changes FIRST
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, newSession) => {
      initialSessionHandled.current = true;
      setSession(newSession);

      if (newSession?.user) {
        loadExpenses(newSession.user.id);
      } else {
        setExpenses([]);
        setLoading(false);
      }
    });

    // THEN check for an existing session. Skip if onAuthStateChange already fired.
    supabase.auth.getSession().then(({ data: { session: existingSession } }) => {
      if (initialSessionHandled.current) return; // already handled above
      setSession(existingSession);
      if (existingSession?.user) {
        loadExpenses(existingSession.user.id);
      } else {
        setExpenses([]);
        setLoading(false);
      }
    });

    return () => subscription.unsubscribe();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const loadExpenses = async (userId: string, isDemo = false) => {
    try {
      setLoading(true);

      if (isDemo) {
        // ✅ BUG FIX: Wrap localStorage parse in try/catch to handle corrupted data
        let storedExpenses: Expense[] | null = null;
        try {
          const raw = localStorage.getItem("demo_expenses");
          if (raw) {
            storedExpenses = (JSON.parse(raw) as Array<Omit<Expense, 'date'> & { date: string }>)
              .map(e => ({ ...e, date: new Date(e.date) }));
          }
        } catch {
          console.warn("Failed to parse demo_expenses from localStorage; resetting.");
          localStorage.removeItem("demo_expenses");
        }

        if (storedExpenses) {
          setExpenses(storedExpenses);
        } else {
          const demoData: Expense[] = [
            { id: "demo-1", amount: 150.00, description: "Supermercado", category: "Alimentação", date: new Date(), type: "despesa", user_id: "demo-user" },
            { id: "demo-2", amount: 5000.00, description: "Salário", category: "Salário", date: new Date(), type: "receita", user_id: "demo-user" },
            { id: "demo-3", amount: 120.00, description: "Internet", category: "Contas", date: new Date(), type: "despesa", user_id: "demo-user" },
          ];
          setExpenses(demoData);
          localStorage.setItem("demo_expenses", JSON.stringify(demoData));
        }
        return;
      }

      const { data, error } = await supabase
        .from('expenses')
        .select('*')
        .eq('user_id', userId)
        .order('date', { ascending: false });

      if (error) throw error;

      if (data) {
        setExpenses(data.map(expense => ({
          ...expense,
          date: new Date(expense.date),
          type: expense.type as 'receita' | 'despesa',
        })));
      }
    } catch (error) {
      console.error('Erro ao carregar despesas:', error);
      toast.error('Erro ao carregar despesas');
    } finally {
      setLoading(false);
    }
  };

  const addExpense = async (expense: Omit<Expense, 'id'>) => {
    if (!session?.user) {
      toast.error("Você precisa estar logado para adicionar registros");
      return;
    }

    if (isDemoMode) {
      const newExpense: Expense = {
        ...expense,
        id: `demo-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        user_id: "demo-user",
      };
      setExpenses(prev => {
        const updated = [newExpense, ...prev];
        localStorage.setItem("demo_expenses", JSON.stringify(updated));
        return updated;
      });
      toast.success(expense.type === 'receita' ? 'Receita registrada (Demo)!' : 'Despesa registrada (Demo)!');
      return;
    }

    try {
      const { data, error } = await supabase
        .from('expenses')
        .insert([{
          amount: expense.amount,
          description: expense.description,
          category: expense.category,
          date: expense.date.toISOString(),
          location: expense.location,
          type: expense.type,
          user_id: session.user.id,
        }])
        .select()
        .single();

      if (error) throw error;

      if (data) {
        const newExpense: Expense = {
          ...data,
          date: new Date(data.date),
          type: data.type as 'receita' | 'despesa',
        };
        // ✅ PERFORMANCE FIX: Optimistically update state instead of forcing a full
        // re-fetch via setTimeout (the old approach introduced a 500 ms delay and
        // a redundant network call on every add).
        setExpenses(prev => [newExpense, ...prev]);
        toast.success(expense.type === 'receita' ? 'Receita registrada com sucesso!' : 'Despesa registrada com sucesso!');
      }
    } catch (error: unknown) {
      console.error('Erro ao adicionar despesa:', error);
      const message = error instanceof Error ? error.message : 'Erro desconhecido';
      toast.error(`Erro ao registrar: ${message}`);
    }
  };

  const updateExpense = async (id: string, updates: Partial<Omit<Expense, 'id'>>) => {
    if (isDemoMode) {
      setExpenses(prev => {
        const updated = prev.map(exp => exp.id === id ? { ...exp, ...updates } : exp);
        localStorage.setItem("demo_expenses", JSON.stringify(updated));
        return updated;
      });
      toast.success('Registro atualizado (Demo)!');
      return;
    }

    try {
      const dbUpdates: Record<string, unknown> = { ...updates };
      if (updates.date) {
        dbUpdates.date = updates.date.toISOString();
      }

      const { data, error } = await supabase
        .from('expenses')
        .update(dbUpdates)
        .eq('id', id)
        .select()
        .single();

      if (error) throw error;

      if (data) {
        setExpenses(prev => prev.map(exp =>
          exp.id === id
            ? { ...exp, ...data, date: new Date(data.date), type: data.type as 'receita' | 'despesa' }
            : exp
        ));
        toast.success('Registro atualizado com sucesso!');
      }
    } catch (error) {
      console.error('Erro ao atualizar despesa:', error);
      toast.error('Erro ao atualizar registro');
    }
  };

  const deleteExpense = async (id: string) => {
    if (isDemoMode) {
      setExpenses(prev => {
        const updated = prev.filter(exp => exp.id !== id);
        localStorage.setItem("demo_expenses", JSON.stringify(updated));
        return updated;
      });
      toast.success('Registro excluído (Demo)!');
      return;
    }

    try {
      const { error } = await supabase
        .from('expenses')
        .delete()
        .eq('id', id);

      if (error) throw error;

      setExpenses(prev => prev.filter(exp => exp.id !== id));
      toast.success('Registro excluído com sucesso!');
    } catch (error) {
      console.error('Erro ao excluir despesa:', error);
      toast.error('Erro ao excluir registro');
    }
  };

  const signOut = async () => {
    if (isDemoMode) {
      localStorage.removeItem("demo_session");
      setIsDemoMode(false);
      setSession(null);
      setExpenses([]);
      toast.success("Logout realizado (Demo)");
      return;
    }
    await supabase.auth.signOut();
    setExpenses([]);
    toast.success("Logout realizado com sucesso");
  };

  const getTotalSpent = () => {
    const currentMonth = selectedDate.getMonth();
    const currentYear = selectedDate.getFullYear();
    return expenses
      .filter(expense => {
        const d = new Date(expense.date);
        return expense.type === 'despesa' &&
          d.getMonth() === currentMonth &&
          d.getFullYear() === currentYear;
      })
      .reduce((total, expense) => total + expense.amount, 0);
  };

  const getTotalIncome = () => {
    const currentMonth = selectedDate.getMonth();
    const currentYear = selectedDate.getFullYear();
    return expenses
      .filter(expense => {
        const d = new Date(expense.date);
        return expense.type === 'receita' &&
          d.getMonth() === currentMonth &&
          d.getFullYear() === currentYear;
      })
      .reduce((total, expense) => total + expense.amount, 0);
  };

  const getBalance = () => getTotalIncome() - getTotalSpent();

  const getExpensesByCategory = () => {
    const currentMonth = selectedDate.getMonth();
    const currentYear = selectedDate.getFullYear();
    return expenses
      .filter(expense => {
        const d = new Date(expense.date);
        return expense.type === 'despesa' &&
          d.getMonth() === currentMonth &&
          d.getFullYear() === currentYear;
      })
      .reduce<Record<string, number>>((acc, expense) => {
        acc[expense.category] = (acc[expense.category] || 0) + expense.amount;
        return acc;
      }, {});
  };

  const getCurrentMonthExpensesByCategory = () => {
    const now = new Date();
    const currentMonth = now.getMonth();
    const currentYear = now.getFullYear();
    return expenses
      .filter(expense => {
        const d = new Date(expense.date);
        return expense.type === 'despesa' &&
          d.getMonth() === currentMonth &&
          d.getFullYear() === currentYear;
      })
      .reduce<Record<string, number>>((acc, expense) => {
        acc[expense.category] = (acc[expense.category] || 0) + expense.amount;
        return acc;
      }, {});
  };

  const getIncomeByCategory = () => {
    const currentMonth = selectedDate.getMonth();
    const currentYear = selectedDate.getFullYear();
    return expenses
      .filter(expense => {
        const d = new Date(expense.date);
        return expense.type === 'receita' &&
          d.getMonth() === currentMonth &&
          d.getFullYear() === currentYear;
      })
      .reduce<Record<string, number>>((acc, expense) => {
        acc[expense.category] = (acc[expense.category] || 0) + expense.amount;
        return acc;
      }, {});
  };

  // ✅ BUG FIX: Use [...expenses] to avoid mutating the state array in place.
  // Array.prototype.sort() sorts in place; calling it directly on the state
  // reference produces unpredictable re-render behaviour.
  const getRecentExpenses = (limit = 5): Expense[] =>
    [...expenses]
      .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())
      .slice(0, limit);

  return (
    <ExpenseContext.Provider value={{
      expenses,
      addExpense,
      deleteExpense,
      updateExpense,
      getTotalSpent,
      getTotalIncome,
      getBalance,
      getExpensesByCategory,
      getCurrentMonthExpensesByCategory,
      getIncomeByCategory,
      getRecentExpenses,
      selectedDate,
      setSelectedDate,
      session,
      loading,
      signOut,
      isDemoMode,
    }}>
      {children}
    </ExpenseContext.Provider>
  );
};
