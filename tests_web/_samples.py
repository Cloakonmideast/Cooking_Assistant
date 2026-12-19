"""Eight realistic recipes for retrieval and pantry tests."""

from _helpers import recipe

BUTTER_CHICKEN = recipe(
    "Butter Chicken", 4,
    ["600 g boneless chicken thighs, cut into pieces", "1 cup plain yogurt", "2 tbsp Kashmiri chilli powder",
     "3 tbsp butter", "1 large onion, finely chopped", "4 cloves garlic, minced", "1 inch ginger, grated",
     "1 cup tomato puree", "1/2 cup heavy cream", "1 tsp garam masala", "1 tsp kasuri methi", "salt to taste"],
    ["Marinate the chicken in yogurt, chilli powder and salt for at least 30 minutes.",
     "Melt the butter in a heavy pan and fry the onion until golden, about 8 minutes.",
     "Add the garlic and ginger and cook for one minute until fragrant.",
     "Pour in the tomato puree and simmer for 15 minutes until the sauce thickens and the oil separates.",
     "Add the marinated chicken and cook for 12 minutes, stirring now and then.",
     "Stir in the cream, garam masala and kasuri methi. Simmer gently for 5 minutes and serve hot."],
    prep=["Cut the chicken into bite-sized pieces.", "Chop the onion finely and mince the garlic."])

DAL_TADKA = recipe(
    "Dal Tadka", 4,
    ["1 cup toor dal", "3 cups water", "1/2 tsp turmeric", "2 tbsp ghee", "1 tsp cumin seeds", "2 dried red chillies",
     "1 onion, chopped", "2 tomatoes, chopped", "4 cloves garlic, sliced", "1 tsp salt", "fresh coriander, chopped"],
    ["Pressure cook the dal with water, turmeric and salt for 4 whistles until soft, then mash lightly.",
     "For the tempering, heat the ghee in a small pan and add the cumin seeds and dried red chillies.",
     "When the cumin seeds splutter, add the sliced garlic and fry until golden brown.",
     "Add the onion and tomatoes and cook for 6 minutes until they break down.",
     "Pour the tadka over the cooked dal, mix well and garnish with fresh coriander."],
    prep=["Rinse the dal in several changes of water until the water runs clear."])

JEERA_RICE = recipe(
    "Jeera Rice", 4,
    ["1 cup basmati rice", "2 tbsp ghee", "1 tsp cumin seeds", "1 bay leaf", "2 cups water", "1/2 tsp salt"],
    ["Heat the ghee in a pot and add the cumin seeds and bay leaf.",
     "When the cumin seeds turn fragrant, add the drained rice and stir gently for one minute.",
     "Pour in the water, add salt and bring to a boil. Cover and cook on low heat for 15 minutes.",
     "Rest the rice covered for 5 minutes, then fluff with a fork."],
    prep=["Rinse the basmati rice until the water runs clear, then soak it for 30 minutes and drain."])

PALAK_PANEER = recipe(
    "Palak Paneer", 3,
    ["400 g fresh spinach", "250 g paneer, cubed", "1 onion, chopped", "2 tomatoes, chopped", "3 cloves garlic",
     "1 green chilli", "1 tbsp butter", "1/2 tsp garam masala", "2 tbsp cream", "1 tsp cumin seeds", "salt to taste"],
    ["Blanch the spinach in boiling water for 2 minutes, then plunge into ice water and blend to a smooth puree.",
     "Heat the butter and fry the cumin seeds, then the onion, garlic and green chilli until soft.",
     "Add the tomatoes and cook until mushy, about 5 minutes.",
     "Stir in the spinach puree and garam masala and simmer for 8 minutes.",
     "Add the paneer cubes and cream and warm through for 3 minutes. Do not boil hard or the paneer turns rubbery."])

PANCAKES = recipe(
    "Fluffy Pancakes", 4,
    ["1 1/2 cups plain flour", "2 tbsp sugar", "2 tsp baking powder", "1/2 tsp salt", "1 cup milk", "1 egg",
     "3 tbsp melted butter", "1 tsp vanilla extract"],
    ["Whisk the flour, sugar, baking powder and salt in a large bowl.",
     "In another bowl beat the milk, egg, melted butter and vanilla together.",
     "Pour the wet ingredients into the dry and stir until just combined. A few lumps are fine.",
     "Heat a lightly greased pan over medium heat and pour in a quarter cup of batter per pancake.",
     "Cook until bubbles form on the surface and the edges look set, about 2 minutes, then flip and cook 1 minute more."])

SPAGHETTI = recipe(
    "Spaghetti Aglio e Olio", 2,
    ["200 g spaghetti", "6 cloves garlic, thinly sliced", "1/3 cup olive oil", "1 tsp chilli flakes",
     "1/4 cup fresh parsley, chopped", "salt", "grated parmesan"],
    ["Boil the spaghetti in well salted water, one tablespoon of salt per litre, until al dente. Save a cup of the pasta water.",
     "Warm the olive oil over low heat and cook the garlic gently until pale gold. Do not let it brown.",
     "Add the chilli flakes, then the drained spaghetti and a splash of pasta water. Toss for one minute.",
     "Finish with parsley and parmesan."])

FRIED_RICE = recipe(
    "Vegetable Fried Rice", 3,
    ["3 cups cooked cold rice", "2 tbsp vegetable oil", "2 eggs, beaten", "1 carrot, diced", "1/2 cup green peas",
     "3 spring onions, sliced", "2 tbsp soy sauce", "1 tsp sesame oil", "2 cloves garlic, minced"],
    ["Heat the oil in a wok over high heat and scramble the eggs, then set them aside.",
     "Stir fry the garlic, carrot and peas for 3 minutes.",
     "Add the cold rice and toss on high heat for 4 minutes, breaking up any clumps.",
     "Add the soy sauce, sesame oil and the eggs. Toss with the spring onions and serve at once."])

BANANA_BREAD = recipe(
    "Banana Bread", 8,
    ["3 ripe bananas, mashed", "1/3 cup melted butter", "3/4 cup sugar", "1 egg", "1 tsp vanilla extract",
     "1 tsp baking soda", "1 1/2 cups plain flour", "1/2 cup walnuts, chopped"],
    ["Preheat the oven to 175 C (350 F) and grease a loaf tin.",
     "Mix the mashed bananas with the melted butter. Stir in the sugar, egg and vanilla.",
     "Sprinkle over the baking soda and fold in the flour and walnuts until just combined.",
     "Pour the batter into the tin and bake for 55 minutes until a skewer comes out clean.",
     "Cool in the tin for 10 minutes, then turn out onto a rack."])

ALL = [BUTTER_CHICKEN, DAL_TADKA, JEERA_RICE, PALAK_PANEER, PANCAKES, SPAGHETTI, FRIED_RICE, BANANA_BREAD]
