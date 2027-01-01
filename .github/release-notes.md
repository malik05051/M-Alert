## M-Alert 3.5.0

- **📰 Bandeau d'infos dans OBS** : les quatre textes (nom, travail, titre rouge, description) s'affichent dans un calque autonome en bas de l'écran OBS, hors des cartes et de la mini-carte (jamais dessiné dans la carte ni écrasé par elle). Les éléments placés en bas (bandeau d'alerte, mini-carte, tableau, notes, encarts, missile) remontent de la hauteur du bandeau.
- **🗺️ Carte de vigilance** : tant que l'utilisateur n'a pas choisi sa propre liste de phénomènes, la carte suit les phénomènes présents le jour choisi (vigilance Météo-France et alertes actives). Une vigilance saisie ou corrigée à la main prime sur les alertes météo M-Alert (carte, info-bulles, PDF, OBS).
- **📱 Notifications mobiles** : le titre de notification mobile préparé par M-Alert-sender est utilisé sur Android, iOS et les notifications push web (par exemple « Inondation imminente ! Restez calme et gagner les hauteurs. (M-Alert) »).
- **🌊 Inondation** : origine « 🤖 Alerte automatique · hauteurs d'eau des stations (Hub'Eau) » affichée dans M-Alert.
- **🗺️ Dézoom et cadrage** : le retour sur toute la France (ou sans département) cadre la carte entière sans marge de bandeau ; un ensemble de nombreux départements (France métropolitaine, vigilance ≥ jaune, alerte nationale) ne dézoome plus au-delà du cadrage « France entière ».
- **📄 PDF de Vigilance** : « Émise le … » reprend la date et l'heure les plus récentes entre la vigilance, ses corrections, l'outlook, les périodes et les alertes M-Alert pertinentes de niveau orange ou rouge.
- **🗺️ Cartes de Vigilance et Vigicrues** : le tracé côtier vagues-submersion (et forte houle en Nouvelle-Calédonie) apparaît sur la carte, l'incrustation OBS et le PDF, entouré d'un double liseré sombre et clair pour le détacher des départements de même couleur ; sur la carte Vigicrues, seuls les tronçons sont colorés, plus les départements.
- **🔊 Redirection OBS** : joue le son « Redirection » par défaut, réglable dans les sons par défaut de M-Alert-sender.
- **🎨 Mode daltonien** : réglage dans les paramètres de M-Alert (palette Okabe-Ito et symboles ● ▲ ◆ ■ ★, pointillés sur les cartes) couvrant l'interface, la carte, les bandeaux, les listes, les tableaux et les légendes ; option aussi dans le script OBS.
- **🛠️ Incrustation OBS** : la carte de Vigilance reste prioritaire sur les mesures ; la mini-carte et le tableau restent affichés après la carte et les mesures ; le bandeau d'évacuation s'affiche et se masque depuis M-Alert-sender ; la page se recharge automatiquement après une mise à jour, avec des adresses de scripts changées et un rechargement sans cache pour que le tracé côtier soit bien mis à jour dans OBS.
- **🗺️ Mini-carte OBS** : les vigilances météo en mini-carte utilisent le rendu NHK des départements concernés en France, sans reprendre la grande carte de Vigilance. L’aperçu démo OBS montre maintenant les rendus plein écran et mini-carte.
- **🛠️ Alertes manuelles dans OBS** : l’alerte sélectionnée dans M-Alert-sender passe avant la carte générale de Vigilance, pour afficher ses départements et niveaux modifiés manuellement.
- **🗺️ Fusion Vigilance OBS** : la carte générale inclut aussi les alertes météo M-Alert actives, en plus des données de Météo-France. La mini-carte conserve l’alerte sélectionnée et ses niveaux manuels.
- **🗺️ Mini-carte OBS** : taille et placement ajustés en bas à droite pour laisser visible la légende de la carte plein écran.
- **🎥 Mini-carte OBS** : affichage NHK en bas à droite, avec l’alerte sélectionnée dans M-Alert-sender, dans toutes les scènes OBS quand « Afficher » est activé.
- **🛠️ Alertes** : passer une alerte de Rouge à Orange met à jour son niveau et son tableau des prévisions ; M-Alert affiche le niveau propre à chaque département.

- Mini-carte NHK agrandie et placée à droite dans OBS.
- Les commandes Carte plein écran et Mini-carte NHK pilotent séparément la carte Vigilance agrégée et l’alerte choisie.

- Mini-carte NHK élargie à 35 % de l’écran ; son aperçu, son déplacement et son zoom ont un cadrage indépendant de la carte Vigilance plein écran.

- Mini-carte NHK liée à l’alerte explicitement choisie, visible dans toutes les scènes OBS quand « Afficher » est choisi.

- Option de carte NHK plein écran : reprend le cadrage de la mini-carte et la masque pendant l’affichage.
- Cartes de l’incrustation : France métropolitaine légèrement déplacée vers la gauche.
