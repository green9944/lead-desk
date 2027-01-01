// The publishable key is meant to be public: the database decides who can see what.
module.exports = (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.status(200).json({ supabaseUrl: process.env.SUPABASE_URL || 'https://ezwvzxrttusmfouebsav.supabase.co', supabaseKey: process.env.SUPABASE_PUBLISHABLE_KEY || 'sb_publishable_AlB3S_0KOmI1vfLUVUTShQ_6vPXE9UF' });
};
