import { createClient } from '@supabase/supabase-js';

export default async function handler(req, res) {
    if (req.method !== 'POST') return res.status(405).json({ message: 'Apenas POST permitido' });

    const { titulo, texto, token } = req.body;

    // Segurança: Verifique se o token enviado pelo Automate é o mesmo do seu sistema
    // Certifique-se de configurar a variável de ambiente ANTIGRAVIT_API_KEY no seu projeto Vercel
    if (token !== process.env.ANTIGRAVIT_API_KEY) {
        return res.status(401).json({ error: 'Não autorizado' });
    }

    try {
        // Lógica de extração (Regex)
        const valorEncontrado = texto.match(/R\$\s?([0-9]+,[0-9]{2})/);
        const valor = valorEncontrado ? parseFloat(valorEncontrado[1].replace(',', '.')) : 0;

        // Extrai o nome do local (ajustado para o padrão Nubank/Inter)
        const localEncontrado = texto.match(/(?:em|no|na)\s(.*?)(?:\spelo|\scom|$)/i);
        const local = localEncontrado ? localEncontrado[1].trim() : "Local não identificado";

        const payload = {
            sistema: "Antigravit",
            data_transacao: new Date().toISOString(),
            descricao: local,
            valor: valor * -1, // Negativo para indicar saída
            banco_origem: titulo,
            status: "Pendente"
        };

        // Inicializa o cliente Supabase
        // Nota: Para inserção via webhook (sem sessão de usuário), idealmente use a SUPABASE_SERVICE_ROLE_KEY
        // para ignorar as políticas de RLS e garantir a gravação.
        const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
        const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.VITE_SUPABASE_ANON_KEY;

        if (supabaseUrl && supabaseKey) {
            const supabase = createClient(supabaseUrl, supabaseKey);

            // Mapeia para a tabela 'expenses' definida no seu projeto
            const { error } = await supabase
                .from('expenses')
                .insert({
                    amount: payload.valor,
                    description: payload.descricao, // Usando o local como descrição
                    date: payload.data_transacao,
                    type: 'expense',
                    category: 'Outros', // Categoria padrão
                    location: payload.descricao, // Opcional, se sua tabela tiver este campo
                    // user_id: '...' // Se necessário, defina um ID fixo ou recupere de alguma forma
                });

            if (error) {
                console.error('Erro ao salvar no Supabase:', error);
                throw new Error(`Erro ao salvar no banco: ${error.message}`);
            }
        } else {
            console.warn('Variáveis do Supabase não configuradas (SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY). Salvamento no banco pulado.');
        }

        return res.status(200).json({ recebido: true, dados: payload });
    } catch (err) {
        console.error(err);
        return res.status(500).json({ error: 'Erro ao processar dados', details: err.message });
    }
}
