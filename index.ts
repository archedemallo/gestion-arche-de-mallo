// ============================================================
// Edge Function : envoyer-mail-formulaire
// ============================================================
// Reçoit un PDF déjà généré côté navigateur (voir generer-pdf.js) et
// l'envoie par mail à l'association, au bureau et au client, via
// l'API Brevo — même prestataire que l'ancien système (Code.gs
// utilisait déjà sendMailBrevo()), pour ne pas ajouter de dépendance
// externe supplémentaire.
//
// Remplace l'ancien envoi Apps Script (mode:'no-cors') : contrairement
// à lui, un échec est maintenant détectable côté formulaire (la
// personne qui saisit est prévenue au lieu que ça échoue en silence).
//
// Option "comptaSeulement" : si true, le mail part uniquement à
// EMAIL_ASSOCIATION (compta), sans le bureau ni le client. Utilisé par
// les reçus fiscaux. Sans cette option, comportement inchangé.
//
// ------------------------------------------------------------
// MISE EN PLACE (à faire manuellement, pas automatisable depuis ici) :
//
// 1. Déployer cette fonction :
//      supabase functions deploy envoyer-mail-formulaire
//
// 2. Configurer les secrets (Project Settings > Edge Functions > Secrets,
//    ou en ligne de commande) :
//      supabase secrets set BREVO_API_KEY=xxxxx
//      supabase secrets set EMAIL_EXPEDITEUR=compta@archedemallo.fr
//      supabase secrets set EMAIL_ASSOCIATION=compta@archedemallo.fr
//      supabase secrets set EMAIL_BUREAU=bureau@archedemallo.fr
//      supabase secrets set EMAIL_REPONSE=archedemallo@gmail.com   (optionnel —
//        adresse où atterrissent les réponses ; sans ce secret, Brevo utilise
//        par défaut l'adresse d'expéditeur)
//
//    BREVO_API_KEY : récupérable dans Brevo > Paramètres du compte >
//    SMTP & API > Clés API. EMAIL_EXPEDITEUR doit être une adresse
//    validée dans Brevo (Expéditeurs, domaine ou adresse).
// ------------------------------------------------------------

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS_HEADERS });

  try {
    // ---- Authentification : appelant doit avoir une session Supabase valide ----
    const authHeader = req.headers.get('Authorization');
    if (!authHeader) throw new Error('Non authentifié.');

    const supabase = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_ANON_KEY') ?? '',
      { global: { headers: { Authorization: authHeader } } }
    );
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) throw new Error('Session expirée — reconnectez-vous puis réessayez.');

    // ---- Paramètres ----
    const { sujet, corps, pdfBase64, pdfNomFichier, emailClient, nomClient, comptaSeulement } = await req.json();
    if (!sujet || !pdfBase64 || !pdfNomFichier) {
      throw new Error('Paramètres manquants (sujet, pdfBase64, pdfNomFichier requis).');
    }

    const BREVO_API_KEY = Deno.env.get('BREVO_API_KEY');
    const EMAIL_EXPEDITEUR = Deno.env.get('EMAIL_EXPEDITEUR');
    const EMAIL_ASSOCIATION = Deno.env.get('EMAIL_ASSOCIATION');
    const EMAIL_BUREAU = Deno.env.get('EMAIL_BUREAU'); // optionnel
    const EMAIL_REPONSE = Deno.env.get('EMAIL_REPONSE'); // optionnel — adresse de réponse (reply-to)

    if (!BREVO_API_KEY || !EMAIL_EXPEDITEUR || !EMAIL_ASSOCIATION) {
      throw new Error(
        "Configuration serveur incomplète : secrets BREVO_API_KEY / EMAIL_EXPEDITEUR / EMAIL_ASSOCIATION à définir (voir commentaire en tête de fichier)."
      );
    }

    // ---- Destinataires : association (toujours) ; bureau + client sauf si "comptaSeulement" ----
    const destinataires: { email: string; name?: string }[] = [{ email: EMAIL_ASSOCIATION }];
    if (!comptaSeulement) {
      if (EMAIL_BUREAU) destinataires.push({ email: EMAIL_BUREAU });
      if (emailClient) destinataires.push({ email: emailClient, name: nomClient || undefined });
    }

    // ---- Envoi via Brevo ----
    const resp = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: {
        accept: 'application/json',
        'content-type': 'application/json',
        'api-key': BREVO_API_KEY,
      },
      body: JSON.stringify({
        sender: { email: EMAIL_EXPEDITEUR, name: "L'Arche de Mallo" },
        to: destinataires,
        ...(EMAIL_REPONSE ? { replyTo: { email: EMAIL_REPONSE } } : {}),
        subject: sujet,
        htmlContent: '<div>' + String(corps || '').replace(/\n/g, '<br>') + '</div>',
        attachment: [{ content: pdfBase64, name: pdfNomFichier }],
      }),
    });

    const resultat = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      throw new Error(resultat.message || `Échec de l'envoi (Brevo, HTTP ${resp.status}).`);
    }

    return new Response(
      JSON.stringify({ ok: true, destinataires: destinataires.map((d) => d.email) }),
      { headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' } }
    );
  } catch (err) {
    return new Response(
      JSON.stringify({ ok: false, error: err instanceof Error ? err.message : String(err) }),
      { status: 400, headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' } }
    );
  }
});
