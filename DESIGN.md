# Règles de style

Une salle de cinéma dans le noir : fond nuit, le jaune du projecteur, une touche de violet.

- **Couleurs** : toujours par les variables de `public/style.css`, définies en sombre et en clair. Le jaune (`--primary`, `--primary-ink` pour un texte ou un contour) signale ce qui se touche ou ce qui avance ; le vert (`--done`) ce qui est vu ; le bleu (`--info`) ce qui arrive ; le violet (`--accent`) les chiffres et les notes.
- **La bande** (`strip()`) : une saison découpée en épisodes, les vus sont pleins. Trait continu au-delà de 30. C'est l'élément reconnaissable de l'app : ne pas la remplacer par un pourcentage.
- **Le poinçon** (`.check`) : bouton rond pour cocher. 48 px dans les listes.
- **Texte** : titres et grands chiffres en Sofia Sans Condensed, le reste dans la police du système.
- **Arrondis** : images 8 px, commandes 10 px, blocs 16 px.
- **Logo** : une bulle de cri de manga jaune, ombre orange, avec un bouton lecture. Source : `public/icon.svg`.
- **Icônes** : Lucide seulement, trait de 2.
- **Toucher** : zones de 44 px, retour visible à l'appui ; survol réservé à la souris.
- **Fluidité** : l'action s'affiche avant la réponse du serveur, et revient en arrière avec un message en cas d'échec. Un écran déjà affiché est mis à jour sur place (`show()`), jamais vidé.
